import {
  Body,
  Controller,
  Post,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { PaymentsWalletService } from '../application/payments-wallet.service.js';
import { PayOrderDto } from '../application/dto/pay-order.dto.js';
import { DemoPaymentsGuard } from './demo-payments.guard.js';

@Controller('payments')
@ApiTags('Payments')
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
  @ApiOperation({
    summary: 'Pay for an order from the user wallet',
    description:
      'Requests the order amount and status from the Orders module, charges the wallet when the order is awaiting payment, and publishes the payment result. eventId makes retries idempotent. Available only in development and test environments.',
  })
  @ApiCreatedResponse({
    description:
      'Payment result (COMPLETED or FAILED, for example insufficient funds)',
    schema: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        eventId: { type: 'string', format: 'uuid' },
        orderId: { type: 'string', format: 'uuid' },
        userId: { type: 'string', example: 'user-123' },
        amountMinor: { type: 'integer', example: 12500 },
        status: { type: 'string', enum: ['COMPLETED', 'FAILED', 'REFUNDED'] },
        failureReason: {
          type: 'string',
          nullable: true,
          example: 'insufficient_funds',
        },
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
  })
  @ApiBadRequestResponse({ description: 'Invalid request body' })
  @ApiForbiddenResponse({
    description: 'Order does not belong to the supplied user',
  })
  @ApiConflictResponse({
    description:
      'eventId was reused for another payment or payment cannot be replayed',
  })
  @ApiNotFoundResponse({
    description:
      'Endpoint is unavailable outside development and test environments',
  })
  payOrder(@Body() input: PayOrderDto) {
    return this.payments.payOrder(input);
  }
}
