import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import type { PaymentCompletedPayload } from '../../../shared/events/event-payloads.js';
import { ShippingService } from '../application/shipping.service.js';

@Injectable()
export class ShippingListener {
  constructor(private readonly shipping: ShippingService) {}

  @OnEvent(EVENT_NAMES.PAYMENT_COMPLETED, { suppressErrors: false })
  async handlePaymentCompleted(event: PaymentCompletedPayload): Promise<void> {
    await this.shipping.dispatchForPaidOrder(event.orderId);
  }
}
