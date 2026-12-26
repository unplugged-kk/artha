import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class CategorySpendingItem {
  @ApiProperty({ example: "uuid-123", nullable: true })
  categoryId: string | null;

  @ApiProperty({ example: "Food & Dining" })
  categoryName: string;

  @ApiProperty({ example: "#3b82f6", nullable: true })
  color: string | null;

  @ApiProperty({ example: 1500.5, nullable: true })
  total: number | null;
}

export class SpendingByCategoryResponse {
  @ApiProperty({ type: [CategorySpendingItem] })
  data: CategorySpendingItem[];

  @ApiProperty({ example: 5000.0, nullable: true })
  totalSpending: number | null;

  @ApiPropertyOptional({ example: 0, nullable: true })
  unclassifiedCredits?: number | null;

  @ApiPropertyOptional({ example: "INR" })
  currency?: string;

  @ApiPropertyOptional({ example: true })
  fxComplete?: boolean;

  @ApiPropertyOptional({ type: [String] })
  missingCurrencies?: string[];

  @ApiPropertyOptional({ type: [String] })
  missingRatePairs?: string[];
}
