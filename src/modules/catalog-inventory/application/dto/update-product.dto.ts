import {
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateProductDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  @ApiPropertyOptional({
    description: 'Replacement product name.',
    maxLength: 200,
    example: 'Insulated Travel Mug - Blue',
  })
  name?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  @ApiPropertyOptional({
    description: 'Replacement product price in the smallest currency unit.',
    minimum: 0,
    maximum: 2_147_483_647,
    example: 2699,
  })
  priceMinor?: number;
}
