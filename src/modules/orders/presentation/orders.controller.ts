import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { CreateOrderDto } from '../application/dto/create-order.dto.js';
import { OrderResponseDto } from '../application/dto/order-response.dto.js';
import { OrdersService } from '../application/orders.service.js';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiConflictResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

@Controller('orders')
@ApiTags('Orders')
@UsePipes(
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  }),
)
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  @ApiOperation({ summary: 'Create an order' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Unique key for safely retrying this order creation request.',
  })
  @ApiCreatedResponse({
    description:
      'The created order, including catalog prices captured at creation.',
    type: OrderResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      'The request failed validation, the idempotency key is missing, or the calculated amount is unsupported.',
  })
  @ApiConflictResponse({
    description:
      'The idempotency key was already used with a different request.',
  })
  @ApiNotFoundResponse({
    description: 'One or more requested products do not exist.',
  })
  create(
    @Body() input: CreateOrderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.orders.createOrder(input, idempotencyKey);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get an order by ID' })
  @ApiOkResponse({ type: OrderResponseDto })
  @ApiNotFoundResponse({ description: 'The order was not found.' })
  findOne(@Param('id', new ParseUUIDPipe()) orderId: string) {
    return this.orders.getOrder(orderId);
  }
}
