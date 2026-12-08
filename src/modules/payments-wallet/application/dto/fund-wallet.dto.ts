import { IsInt, IsUUID, Max, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class FundWalletDto {
  @ApiProperty({
    description: 'Unique idempotency key for this funding operation',
    format: 'uuid',
    example: 'c3e3a817-e782-4f69-8824-f457c1eb54ad',
  })
  @IsUUID()
  eventId!: string;

  @ApiProperty({
    description: 'Amount to credit in minor currency units',
    minimum: 1,
    maximum: 2147483647,
    example: 5000,
  })
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  amountMinor!: number;
}
