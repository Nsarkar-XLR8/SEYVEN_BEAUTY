import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsString, Min } from 'class-validator';

export class UpdateOrderReturnDto {
  @ApiPropertyOptional({ description: 'NOT_RECEIVED, RECEIVED, or CLAIMED' })
  @IsOptional()
  @IsString()
  returnReceiptStatus?: string;

  @ApiPropertyOptional({ description: 'Return reason (e.g., Paid Return - Nibe na)' })
  @IsOptional()
  @IsString()
  returnReason?: string;

  @ApiPropertyOptional({ description: 'Actual net courier loss in BDT from Pathao/Steadfast invoice' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  returnNetLossBdt?: number;
}
