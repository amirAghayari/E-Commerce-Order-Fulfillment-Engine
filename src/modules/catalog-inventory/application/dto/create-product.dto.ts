import {
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateProductDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name!: string;

  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  priceMinor!: number;

  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  availableStock!: number;
}
