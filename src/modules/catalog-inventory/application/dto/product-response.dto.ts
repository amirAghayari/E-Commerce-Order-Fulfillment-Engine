import { ApiProperty } from '@nestjs/swagger';

export class ProductResponseDto {
  @ApiProperty({
    description: 'Product identifier.',
    format: 'uuid',
    example: '8e3f151d-5484-4eb9-b5a3-4f82bb50dc01',
  })
  id!: string;

  @ApiProperty({
    description: 'Product name.',
    example: 'Insulated Travel Mug',
  })
  name!: string;

  @ApiProperty({
    description: 'Product price in the smallest currency unit.',
    minimum: 0,
    example: 2499,
  })
  priceMinor!: number;

  @ApiProperty({
    description: 'Quantity currently available in inventory.',
    minimum: 0,
    example: 120,
  })
  availableStock!: number;

  @ApiProperty({
    description: 'Quantity currently reserved for orders.',
    minimum: 0,
    example: 4,
  })
  reservedStock!: number;

  @ApiProperty({
    description: 'Product record version.',
    minimum: 1,
    example: 1,
  })
  version!: number;
}
