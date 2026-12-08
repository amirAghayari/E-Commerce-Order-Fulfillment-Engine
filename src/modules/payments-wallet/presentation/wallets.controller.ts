import {
  Body,
  Controller,
  Param,
  Post,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { FundWalletDto } from '../application/dto/fund-wallet.dto.js';
import { PaymentsWalletService } from '../application/payments-wallet.service.js';
import { DemoPaymentsGuard } from './demo-payments.guard.js';

@Controller('wallets')
@ApiTags('Wallets')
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
  @ApiOperation({
    summary: 'Fund a user wallet',
    description:
      'Credits a wallet by a positive amount in minor currency units. Reusing the same eventId with identical details is idempotent. Available only in development and test environments.',
  })
  @ApiParam({
    name: 'userId',
    description: 'Wallet owner identifier',
    example: 'user-123',
  })
  @ApiCreatedResponse({
    description: 'Wallet balance after funding',
    schema: {
      type: 'object',
      properties: {
        userId: { type: 'string', example: 'user-123' },
        balanceMinor: { type: 'integer', example: 5000 },
        duplicate: { type: 'boolean', example: false },
      },
    },
  })
  @ApiBadRequestResponse({ description: 'Invalid eventId or amountMinor' })
  @ApiConflictResponse({
    description:
      'eventId was reused with different details or balance limit exceeded',
  })
  @ApiNotFoundResponse({
    description:
      'Endpoint is unavailable outside development and test environments',
  })
  fund(@Param('userId') userId: string, @Body() input: FundWalletDto) {
    return this.payments.fundWallet(userId, input.eventId, input.amountMinor);
  }
}
