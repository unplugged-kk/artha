import { Injectable, Optional } from "@nestjs/common";
import { McpServer } from "@modelcontextprotocol/server";
import { AccountsService } from "../../accounts/accounts.service";
import { TransactionAnalyticsService } from "../../transactions/transaction-analytics.service";
import { OrdinaryCashSummaryService } from "../../transactions/ordinary-cash-summary.service";
import { resolveUserContext, hasScope } from "../mcp-context";
import { formatDateYMD, todayYMD } from "../../common/date-utils";

@Injectable()
export class McpFinancialSummaryResource {
  constructor(
    private readonly accountsService: AccountsService,
    private readonly analyticsService: TransactionAnalyticsService,
    @Optional()
    private readonly ordinaryCashSummaryService?: OrdinaryCashSummaryService,
  ) {}

  register(server: McpServer) {
    server.registerResource(
      "financial-summary",
      "artha://financial-summary",
      {
        // Live data: a cached answer here is a stale figure, not a stale name.
        cacheHint: { ttlMs: 0, cacheScope: "private" },
        title: "Financial summary",
        description:
          "High-level financial snapshot: income, expenses, net worth",
      },
      async (_uri, ctx) => {
        const user = resolveUserContext(ctx);
        if (!user) {
          return {
            contents: [
              {
                uri: "artha://financial-summary",
                text: "Error: No user context",
              },
            ],
          };
        }
        if (!hasScope(user.scopes, "read")) {
          return {
            contents: [
              {
                uri: "artha://financial-summary",
                text: 'Error: Insufficient scope. Requires "read" scope.',
              },
            ],
          };
        }

        try {
          const now = new Date();
          const startOfMonth = formatDateYMD(
            new Date(now.getFullYear(), now.getMonth(), 1),
          );
          const endDate = todayYMD();

          const [accountSummary, ordinaryMonth, registerMonth] =
            await Promise.all([
              this.accountsService.getSummary(user.userId),
              // Ordinary semantics: investment-linked cash, transfers and VOID
              // rows are not spending or income. The register summary below is
              // the fallback for a module graph without the ordinary service.
              this.ordinaryCashSummaryService
                ? this.ordinaryCashSummaryService.getOrdinarySummary(
                    user.userId,
                    { startDate: startOfMonth, endDate },
                  )
                : Promise.resolve(null),
              this.ordinaryCashSummaryService
                ? Promise.resolve(null)
                : this.analyticsService.getSummary(
                    user.userId,
                    undefined,
                    startOfMonth,
                    endDate,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    true,
                    true,
                  ),
            ]);
          const monthSummary = ordinaryMonth ?? registerMonth;

          return {
            contents: [
              {
                uri: "artha://financial-summary",
                mimeType: "application/json",
                text: JSON.stringify(
                  {
                    netWorth: accountSummary,
                    currentMonth: {
                      period: { startDate: startOfMonth, endDate },
                      ...monthSummary,
                      // Legacy keys carry the same ordinary numbers so a client
                      // written against the old envelope keeps reading values
                      // (it now gets ordinary semantics, which is the fix).
                      ...(ordinaryMonth
                        ? {
                            totalIncome: ordinaryMonth.ordinaryIncome,
                            totalExpenses: ordinaryMonth.ordinaryExpenses,
                            netCashFlow: ordinaryMonth.netOrdinaryCashFlow,
                            transactionCount:
                              ordinaryMonth.ordinaryTransactionCount,
                          }
                        : {}),
                    },
                  },
                  null,
                  2,
                ),
              },
            ],
          };
        } catch {
          return {
            contents: [
              {
                uri: "artha://financial-summary",
                text: "Error: An error occurred while loading financial summary",
              },
            ],
          };
        }
      },
    );
  }
}
