import { IsString, IsNotEmpty, IsUUID, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class PayOrderDto {
  @ApiProperty({
    description: 'Order identifier',
    format: 'uuid',
    example: 'c3e3a817-e782-4f69-8824-f457c1eb54ad',
  })
  @ApiProperty({
    description: 'Unique idempotency key for this payment attempt',
    format: 'uuid',
    example: 'a7e4f17f-a2f7-4e8d-a9a8-2cce426d7081',
  })
  @IsUUID()
  orderId!: string;

  @IsUUID()
  eventId!: string;

  @ApiProperty({
    description: 'User who owns the order and wallet',
    maxLength: 200,
    example: 'user-123',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  userId!: string;
}
