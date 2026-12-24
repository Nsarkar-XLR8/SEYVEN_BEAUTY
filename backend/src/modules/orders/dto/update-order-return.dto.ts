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

  @ApiPropertyOptional({ description: 'Actual date when courier marked parcel returned (ISO/YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  returnedAt?: string;

  @ApiPropertyOptional({ description: 'Return consignment ID (e.g. RS181226WGSFY7)' })
  @IsOptional()
  @IsString()
  returnConsignmentId?: string;

  @ApiPropertyOptional({ description: 'Current reverse transit status (e.g. Return In Transit)' })
  @IsOptional()
  @IsString()
  returnCourierStatus?: string;
}
