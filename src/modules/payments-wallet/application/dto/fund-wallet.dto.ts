import { IsInt, IsUUID, Max, Min } from 'class-validator';

export class FundWalletDto {
  @IsUUID()
  eventId!: string;

  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  amountMinor!: number;
}
