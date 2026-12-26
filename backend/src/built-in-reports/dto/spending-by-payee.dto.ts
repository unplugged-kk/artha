import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class PayeeSpendingItem {
  @ApiProperty({ example: "uuid-123", nullable: true })
  payeeId: string | null;

  @ApiProperty({ example: "Amazon" })
  payeeName: string;

  @ApiProperty({ example: 500.0, nullable: true })
  total: number | null;

  @ApiPropertyOptional({ example: 25.0, nullable: true })
  credits?: number | null;
}

export class SpendingByPayeeResponse {
  @ApiProperty({ type: [PayeeSpendingItem] })
  data: PayeeSpendingItem[];

  @ApiProperty({ example: 5000.0, nullable: true })
  totalSpending: number | null;

  @ApiPropertyOptional({ example: 100.0, nullable: true })
  totalCredits?: number | null;

  @ApiPropertyOptional({ example: "INR" })
  currency?: string;

  @ApiPropertyOptional({ example: true })
  fxComplete?: boolean;

  @ApiPropertyOptional({ type: [String] })
  missingCurrencies?: string[];

  @ApiPropertyOptional({ type: [String] })
  missingRatePairs?: string[];
}
