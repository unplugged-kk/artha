import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class IncomeSourceItem {
  @ApiProperty({ example: "uuid-123", nullable: true })
  categoryId: string | null;

  @ApiProperty({ example: "Salary" })
  categoryName: string;

  @ApiProperty({ example: "#22c55e", nullable: true })
  color: string | null;

  @ApiProperty({ example: 5000.0, nullable: true })
  total: number | null;
}

export class IncomeBySourceResponse {
  @ApiProperty({ type: [IncomeSourceItem] })
  data: IncomeSourceItem[];

  @ApiProperty({ example: 8000.0, nullable: true })
  totalIncome: number | null;

  @ApiPropertyOptional({ example: "INR" })
  currency?: string;

  @ApiPropertyOptional({ example: true })
  fxComplete?: boolean;

  @ApiPropertyOptional({ type: [String] })
  missingCurrencies?: string[];

  @ApiPropertyOptional({ type: [String] })
  missingRatePairs?: string[];
}
