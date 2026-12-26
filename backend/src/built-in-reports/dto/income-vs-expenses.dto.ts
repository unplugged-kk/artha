import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class MonthlyIncomeExpenseItem {
  @ApiProperty({ example: "2024-01" })
  month: string;

  @ApiProperty({ example: 5000.0, nullable: true })
  income: number | null;

  @ApiProperty({ example: 3500.0, nullable: true })
  expenses: number | null;

  @ApiProperty({ example: 1500.0, nullable: true })
  net: number | null;

  @ApiPropertyOptional({ example: 0, nullable: true })
  unclassifiedCredits?: number | null;

  @ApiPropertyOptional({ example: true })
  fxComplete?: boolean;
}

export class IncomeExpenseTotals {
  @ApiProperty({ example: 60000.0, nullable: true })
  income: number | null;

  @ApiProperty({ example: 42000.0, nullable: true })
  expenses: number | null;

  @ApiProperty({ example: 18000.0, nullable: true })
  net: number | null;

  @ApiPropertyOptional({ example: 0, nullable: true })
  unclassifiedCredits?: number | null;
}

export class IncomeVsExpensesResponse {
  @ApiProperty({ type: [MonthlyIncomeExpenseItem] })
  data: MonthlyIncomeExpenseItem[];

  @ApiProperty({ type: IncomeExpenseTotals })
  totals: IncomeExpenseTotals;

  @ApiPropertyOptional({ example: "INR" })
  currency?: string;

  @ApiPropertyOptional({ example: true })
  fxComplete?: boolean;

  @ApiPropertyOptional({ type: [String] })
  missingCurrencies?: string[];

  @ApiPropertyOptional({ type: [String] })
  missingRatePairs?: string[];
}
