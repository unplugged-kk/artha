import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class CategorySpendingComparisonItem {
  @ApiPropertyOptional()
  categoryId: string | null;

  @ApiProperty()
  categoryName: string;

  @ApiPropertyOptional()
  color: string | null;

  @ApiProperty()
  currentTotal: number;

  @ApiProperty()
  previousTotal: number;

  @ApiProperty()
  change: number;

  @ApiProperty()
  changePercent: number;
}

export class MonthlyComparisonIncomeExpenses {
  @ApiProperty()
  currentMonth: string;

  @ApiProperty()
  previousMonth: string;

  @ApiProperty({ nullable: true })
  currentIncome: number | null;

  @ApiProperty({ nullable: true })
  previousIncome: number | null;

  @ApiProperty({ nullable: true })
  incomeChange: number | null;

  @ApiProperty({ nullable: true })
  incomeChangePercent: number | null;

  @ApiProperty({ nullable: true })
  currentExpenses: number | null;

  @ApiProperty({ nullable: true })
  previousExpenses: number | null;

  @ApiProperty({ nullable: true })
  expensesChange: number | null;

  @ApiProperty({ nullable: true })
  expensesChangePercent: number | null;

  @ApiProperty({ nullable: true })
  currentSavings: number | null;

  @ApiProperty({ nullable: true })
  previousSavings: number | null;

  @ApiProperty({ nullable: true })
  savingsChange: number | null;

  @ApiProperty({ nullable: true })
  savingsChangePercent: number | null;
}

export class MonthlyComparisonNotes {
  @ApiProperty()
  savingsNote: string;

  @ApiProperty()
  incomeNote: string;
}

export class CategorySpendingSnapshot {
  @ApiPropertyOptional()
  categoryId: string | null;

  @ApiProperty()
  categoryName: string;

  @ApiPropertyOptional()
  color: string | null;

  @ApiProperty({ nullable: true })
  total: number | null;
}

export class MonthlyComparisonExpenses {
  @ApiProperty({ type: [CategorySpendingSnapshot] })
  currentMonth: CategorySpendingSnapshot[];

  @ApiProperty({ type: [CategorySpendingSnapshot] })
  previousMonth: CategorySpendingSnapshot[];

  @ApiProperty({ type: [CategorySpendingComparisonItem] })
  comparison: CategorySpendingComparisonItem[];

  @ApiProperty({ nullable: true })
  currentTotal: number | null;

  @ApiProperty({ nullable: true })
  previousTotal: number | null;
}

export class TopCategoriesComparison {
  @ApiProperty({ type: [CategorySpendingSnapshot] })
  currentMonth: CategorySpendingSnapshot[];

  @ApiProperty({ type: [CategorySpendingSnapshot] })
  previousMonth: CategorySpendingSnapshot[];
}

export class NetWorthMonthlyPoint {
  @ApiProperty()
  month: string;

  @ApiProperty()
  netWorth: number;
}

export class MonthlyComparisonNetWorth {
  @ApiProperty({ type: [NetWorthMonthlyPoint] })
  monthlyHistory: NetWorthMonthlyPoint[];

  @ApiProperty()
  currentNetWorth: number;

  @ApiProperty()
  previousNetWorth: number;

  @ApiProperty()
  netWorthChange: number;

  @ApiProperty()
  netWorthChangePercent: number;
}

export class InvestmentAccountPerformance {
  @ApiProperty()
  accountId: string;

  @ApiProperty()
  accountName: string;

  @ApiProperty()
  currentValue: number;

  @ApiProperty()
  startValue: number;

  @ApiProperty()
  annualizedReturn: number;
}

export class InvestmentTopMover {
  @ApiProperty()
  securityId: string;

  @ApiProperty()
  symbol: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  currentPrice: number;

  @ApiProperty()
  previousPrice: number;

  @ApiProperty()
  change: number;

  @ApiProperty()
  changePercent: number;

  @ApiPropertyOptional()
  marketValue: number | null;
}

export class MonthlyComparisonInvestments {
  @ApiProperty({ type: [InvestmentAccountPerformance] })
  accountPerformance: InvestmentAccountPerformance[];

  @ApiProperty({ type: [InvestmentTopMover] })
  topMovers: InvestmentTopMover[];
}

export class MonthlyComparisonResponse {
  @ApiProperty()
  currentMonth: string;

  @ApiProperty()
  previousMonth: string;

  @ApiProperty()
  currentMonthLabel: string;

  @ApiProperty()
  previousMonthLabel: string;

  @ApiProperty()
  currency: string;

  @ApiPropertyOptional({ example: true })
  fxComplete?: boolean;

  @ApiPropertyOptional({ type: [String] })
  missingCurrencies?: string[];

  @ApiPropertyOptional({ type: [String] })
  missingRatePairs?: string[];

  @ApiProperty({ type: MonthlyComparisonIncomeExpenses })
  incomeExpenses: MonthlyComparisonIncomeExpenses;

  @ApiProperty({ type: MonthlyComparisonNotes })
  notes: MonthlyComparisonNotes;

  @ApiProperty({ type: MonthlyComparisonExpenses })
  expenses: MonthlyComparisonExpenses;

  @ApiProperty({ type: TopCategoriesComparison })
  topCategories: TopCategoriesComparison;

  @ApiProperty({ type: MonthlyComparisonNetWorth })
  netWorth: MonthlyComparisonNetWorth;

  @ApiProperty({ type: MonthlyComparisonInvestments })
  investments: MonthlyComparisonInvestments;
}
