import {
  Body,
  Controller,
  Param,
  Post,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { FundWalletDto } from '../application/dto/fund-wallet.dto.js';
import { PaymentsWalletService } from '../application/payments-wallet.service.js';
import { DemoPaymentsGuard } from './demo-payments.guard.js';

@Controller('wallets')
@UsePipes(
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  }),
)
export class WalletsController {
  constructor(private readonly payments: PaymentsWalletService) {}

  @Post(':userId/fund')
  @UseGuards(DemoPaymentsGuard)
  fund(@Param('userId') userId: string, @Body() input: FundWalletDto) {
    return this.payments.fundWallet(userId, input.eventId, input.amountMinor);
  }
}
