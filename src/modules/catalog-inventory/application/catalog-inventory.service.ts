import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CreateProductDto } from './dto/create-product.dto.js';
import { UpdateProductDto } from './dto/update-product.dto.js';
import type {
  ReserveStockResult,
  StockReservationItem,
} from '../domain/stock-reservation.js';
import type { EventMetadata } from '../../../shared/events/event-payloads.js';
import { Product } from '../infrastructure/product.entity.js';
import { ProductRepository } from '../infrastructure/product.repository.js';
import { StockReservationRepository } from '../infrastructure/stock-reservation.repository.js';

const MAX_POSTGRES_INTEGER = 2_147_483_647;

@Injectable()
export class CatalogInventoryService {
  constructor(
    private readonly products: ProductRepository,
    private readonly reservations: StockReservationRepository,
  ) {}

  createProduct(input: CreateProductDto): Promise<Product> {
    return this.products.create(input);
  }
  findAllProducts(): Promise<Product[]> {
    return this.products.findAll();
  }

  async findProduct(productId: string): Promise<Product> {
    const product = await this.products.findById(productId);
    if (!product)
      throw new NotFoundException(`Product ${productId} was not found`);
    return product;
  }

  async findPrices(
    productIds: readonly string[],
  ): Promise<{ productId: string; unitPriceMinor: number }[]> {
    const products = await this.products.findPricesByIds(productIds);
    return products.map(({ id, priceMinor }) => ({
      productId: id,
      unitPriceMinor: priceMinor,
    }));
  }

  async updateProduct(
    productId: string,
    input: UpdateProductDto,
  ): Promise<Product> {
    const product = await this.products.update(productId, input);
    if (!product)
      throw new NotFoundException(`Product ${productId} was not found`);
    return product;
  }

  async deleteProduct(productId: string): Promise<void> {
    if ((await this.products.delete(productId)) === 'missing')
      throw new NotFoundException(`Product ${productId} was not found`);
  }

  async reserveStock(
    orderId: string,
    items: readonly StockReservationItem[],
    metadata: EventMetadata,
  ): Promise<ReserveStockResult> {
    this.validateOrderId(orderId);
    const result = await this.reservations.reserve(
      orderId,
      this.normalizeItems(items),
      metadata,
    );
    if (result === 'different-reservation') {
      throw new ConflictException(
        `Order ${orderId} already has a different stock reservation`,
      );
    }
    return result;
  }

  async releaseStock(
    orderId: string,
    metadata: EventMetadata,
  ): Promise<boolean> {
    this.validateOrderId(orderId);
    return this.reservations.release(orderId, metadata);
  }

  private validateOrderId(orderId: string): void {
    if (!orderId.trim())
      throw new BadRequestException('orderId must be non-empty');
  }

  // this method is used to normalize the stock reservation items. It takes an array of StockReservationItem objects and performs validation checks on each item. It ensures that each item has a valid productId and a positive integer quantity. It also checks for duplicate productIds and sums their quantities. If any validation fails, it throws a BadRequestException with an appropriate error message. Finally, it returns a sorted array of normalized StockReservationItem objects.
  private normalizeItems(
    items: readonly StockReservationItem[],
  ): StockReservationItem[] {
    if (items.length === 0)
      throw new BadRequestException('At least one item is required');
    const quantitiesByProduct = new Map<string, number>();
    for (const { productId, quantity } of items) {
      if (!productId || !Number.isSafeInteger(quantity) || quantity <= 0) {
        throw new BadRequestException(
          'Each item must have a productId and a positive integer quantity',
        );
      }
      // Check for duplicate productIds and sum their quantities
      const total = (quantitiesByProduct.get(productId) ?? 0) + quantity;
      if (!Number.isSafeInteger(total) || total > MAX_POSTGRES_INTEGER)
        throw new BadRequestException('Requested quantity is too large');
      quantitiesByProduct.set(productId, total);
    }
    return [...quantitiesByProduct]
      .map(([productId, quantity]) => ({ productId, quantity }))
      .sort((a, b) => a.productId.localeCompare(b.productId));
  }
}
