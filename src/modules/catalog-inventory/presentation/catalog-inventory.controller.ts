import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { CatalogInventoryService } from '../application/catalog-inventory.service.js';
import { CreateProductDto } from '../application/dto/create-product.dto.js';
import { UpdateProductDto } from '../application/dto/update-product.dto.js';

@Controller('products')
@UsePipes(
  new ValidationPipe({
    whitelist: true, // Ignore properties that do not have any decorators in the DTO class.
    forbidNonWhitelisted: true, // Throw an error if any properties that do not have any decorators in the DTO class are present in the request body.
    transform: true, // Automatically transform payloads to be objects typed according to their DTO classes.
  }),
)
export class CatalogInventoryController {
  constructor(private readonly catalogInventory: CatalogInventoryService) {}

  @Post()
  create(@Body() input: CreateProductDto) {
    return this.catalogInventory.createProduct(input);
  }

  @Get()
  findAll() {
    return this.catalogInventory.findAllProducts();
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) productId: string) {
    return this.catalogInventory.findProduct(productId);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) productId: string,
    @Body() input: UpdateProductDto,
  ) {
    return this.catalogInventory.updateProduct(productId, input);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', ParseUUIDPipe) productId: string) {
    return this.catalogInventory.deleteProduct(productId);
  }
}
