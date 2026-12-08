import {
  Body,
  Controller,
  Post,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { PaymentsWalletService } from '../application/payments-wallet.service.js';
import { PayOrderDto } from '../application/dto/pay-order.dto.js';
import { DemoPaymentsGuard } from './demo-payments.guard.js';

@Controller('payments')
@UsePipes(
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  }),
)
export class PaymentsController {
  constructor(private readonly payments: PaymentsWalletService) {}

  @Post()
  @UseGuards(DemoPaymentsGuard)
  payOrder(@Body() input: PayOrderDto) {
    return this.payments.payOrder(input);
  }
}
