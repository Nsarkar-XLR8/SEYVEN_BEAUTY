import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsString, Min } from 'class-validator';

export class UpdateResellerDispatchDto {
  @ApiProperty({ description: 'Supplier or importer name (e.g., Azan Wholesale)', example: 'Azan Wholesale' })
  @IsString()
  supplierName!: string;

  @ApiPropertyOptional({ description: 'Order reference ID on supplier portal', example: 'ORD-20261203-0230414' })
  @IsOptional()
  @IsString()
  supplierOrderRef?: string;

  @ApiProperty({ description: 'Wholesale product cost in BDT', example: 330 })
  @IsNumber()
  @Min(0)
  supplierProductCostBdt!: number;

  @ApiProperty({ description: 'Supplier delivery fee in BDT', example: 80 })
  @IsNumber()
  @Min(0)
  supplierDeliveryFeeBdt!: number;

  @ApiProperty({ description: 'Supplier packaging fee in BDT', example: 15 })
  @IsNumber()
  @Min(0)
  supplierPackagingFeeBdt!: number;

  @ApiPropertyOptional({ description: 'Courier consignment/tracking ID provided by supplier', example: 'DA031226H84M6L' })
  @IsOptional()
  @IsString()
  trackingCode?: string;

  @ApiPropertyOptional({ description: 'Settlement status: PENDING, RECEIVABLE, SETTLED, RTO_LOSS' })
  @IsOptional()
  @IsString()
  supplierSettlementStatus?: string;
}
