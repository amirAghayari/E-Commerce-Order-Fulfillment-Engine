import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateOrderItemDto {
  @IsUUID()
  @ApiProperty({
    description: 'UUID of the product to order.',
    format: 'uuid',
    example: '8e3f151d-5484-4eb9-b5a3-4f82bb50dc01',
  })
  productId!: string;

  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  @ApiProperty({
    description: 'Number of units to order.',
    minimum: 1,
    maximum: 2_147_483_647,
    example: 2,
  })
  quantity!: number;
}

export class CreateOrderDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  @ApiProperty({
    description: 'Identifier of the user placing the order.',
    maxLength: 200,
    example: 'user-123',
  })
  userId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CreateOrderItemDto)
  @ApiProperty({
    description:
      'One to 100 product/quantity pairs. Prices are resolved by the catalog.',
    type: () => [CreateOrderItemDto],
    minItems: 1,
    maxItems: 100,
    example: [
      {
        productId: '8e3f151d-5484-4eb9-b5a3-4f82bb50dc01',
        quantity: 2,
      },
    ],
  })
  items!: CreateOrderItemDto[];
}
