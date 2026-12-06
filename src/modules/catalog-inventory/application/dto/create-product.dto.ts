import {
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateProductDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  @ApiProperty({
    description: 'Product name.',
    maxLength: 200,
    example: 'Insulated Travel Mug',
  })
  name!: string;

  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  @ApiProperty({
    description:
      'Product price in the smallest currency unit (for example, cents).',
    minimum: 0,
    maximum: 2_147_483_647,
    example: 2499,
  })
  priceMinor!: number;

  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  @ApiProperty({
    description: 'Quantity currently available in inventory.',
    minimum: 0,
    maximum: 2_147_483_647,
    example: 120,
  })
  availableStock!: number;
}
