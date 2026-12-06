import {
  Body,
  Controller,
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
  ApiNotFoundResponse,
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
  @ApiCreatedResponse({
    description:
      'The created order, including catalog prices captured at creation.',
    type: OrderResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      'The request failed validation or the calculated order amount is unsupported.',
  })
  @ApiNotFoundResponse({
    description: 'One or more requested products do not exist.',
  })
  create(@Body() input: CreateOrderDto) {
    return this.orders.createOrder(input);
  }
}
