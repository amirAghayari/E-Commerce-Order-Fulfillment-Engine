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
import { ProductResponseDto } from '../application/dto/product-response.dto.js';
import { UpdateProductDto } from '../application/dto/update-product.dto.js';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

@Controller('products')
@ApiTags('Products')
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
  @ApiOperation({ summary: 'Create a product' })
  @ApiCreatedResponse({
    description: 'The created product.',
    type: ProductResponseDto,
  })
  @ApiBadRequestResponse({ description: 'The request body failed validation.' })
  create(@Body() input: CreateProductDto) {
    return this.catalogInventory.createProduct(input);
  }

  @Get()
  @ApiOperation({ summary: 'List products' })
  @ApiOkResponse({
    description: 'The products in the catalog.',
    type: ProductResponseDto,
    isArray: true,
  })
  findAll() {
    return this.catalogInventory.findAllProducts();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a product by ID' })
  @ApiParam({
    name: 'id',
    description: 'Product UUID.',
    format: 'uuid',
    example: '8e3f151d-5484-4eb9-b5a3-4f82bb50dc01',
  })
  @ApiOkResponse({
    description: 'The requested product.',
    type: ProductResponseDto,
  })
  @ApiBadRequestResponse({ description: 'The ID is not a valid UUID.' })
  @ApiNotFoundResponse({ description: 'No product exists with this ID.' })
  findOne(@Param('id', ParseUUIDPipe) productId: string) {
    return this.catalogInventory.findProduct(productId);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a product' })
  @ApiParam({
    name: 'id',
    description: 'Product UUID.',
    format: 'uuid',
    example: '8e3f151d-5484-4eb9-b5a3-4f82bb50dc01',
  })
  @ApiOkResponse({
    description: 'The updated product.',
    type: ProductResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      'The ID is not a valid UUID or the request body failed validation.',
  })
  @ApiNotFoundResponse({ description: 'No product exists with this ID.' })
  update(
    @Param('id', ParseUUIDPipe) productId: string,
    @Body() input: UpdateProductDto,
  ) {
    return this.catalogInventory.updateProduct(productId, input);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a product' })
  @ApiParam({
    name: 'id',
    description: 'Product UUID.',
    format: 'uuid',
    example: '8e3f151d-5484-4eb9-b5a3-4f82bb50dc01',
  })
  @ApiNoContentResponse({ description: 'The product was deleted.' })
  @ApiBadRequestResponse({ description: 'The ID is not a valid UUID.' })
  @ApiNotFoundResponse({ description: 'No product exists with this ID.' })
  remove(@Param('id', ParseUUIDPipe) productId: string) {
    return this.catalogInventory.deleteProduct(productId);
  }
}
