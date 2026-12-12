import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EventsModule } from '../../shared/events/events.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { PaymentsWalletService } from './application/payments-wallet.service.js';
import { PaymentsCompensationListener } from './listeners/payments-compensation.listener.js';
import { PaymentEntity } from './infrastructure/payment.entity.js';
import { WalletEntity } from './infrastructure/wallet.entity.js';
import { WalletTransactionEntity } from './infrastructure/wallet-transaction.entity.js';
import { WalletPaymentsRepository } from './infrastructure/wallet-payments.repository.js';
import { PaymentsController } from './presentation/payments.controller.js';
import { DemoPaymentsGuard } from './presentation/demo-payments.guard.js';
import { WalletsController } from './presentation/wallets.controller.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      WalletEntity,
      WalletTransactionEntity,
      PaymentEntity,
    ]),
    EventsModule,
    OrdersModule,
  ],
  controllers: [PaymentsController, WalletsController],
  providers: [
    PaymentsWalletService,
    PaymentsCompensationListener,
    WalletPaymentsRepository,
    DemoPaymentsGuard,
  ],
})
export class PaymentsWalletModule {}
