import { IsString, IsNotEmpty, IsUUID, MaxLength } from 'class-validator';

export class PayOrderDto {
  @IsUUID()
  orderId!: string;

  @IsUUID()
  eventId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  userId!: string;
}
