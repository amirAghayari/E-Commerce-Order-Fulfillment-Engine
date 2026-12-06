import { ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, QueryFailedError, Repository } from 'typeorm';
import { Product } from './product.entity.js';

@Injectable()
export class ProductRepository {
  constructor(
    @InjectRepository(Product) private readonly products: Repository<Product>,
  ) {}

  create(
    input: Pick<Product, 'name' | 'priceMinor' | 'availableStock'>,
  ): Promise<Product> {
    return this.products.save(
      this.products.create({ ...input, reservedStock: 0 }),
    );
  }

  findAll(): Promise<Product[]> {
    return this.products.find({ order: { name: 'ASC' } });
  }
  findById(productId: string): Promise<Product | null> {
    return this.products.findOneBy({ id: productId });
  }

  findPricesByIds(
    productIds: readonly string[],
  ): Promise<Pick<Product, 'id' | 'priceMinor'>[]> {
    if (productIds.length === 0) return Promise.resolve([]);
    return this.products.find({
      select: { id: true, priceMinor: true },
      where: { id: In([...productIds]) },
    });
  }

  async update(
    productId: string,
    input: Partial<Pick<Product, 'name' | 'priceMinor' | 'availableStock'>>,
  ): Promise<Product | null> {
    const result = await this.products.update({ id: productId }, input);
    if (result.affected === 0) return null;
    return this.products.findOneBy({ id: productId });
  }

  async delete(productId: string): Promise<'deleted' | 'missing'> {
    try {
      const result = await this.products.delete(productId);
      return result.affected === 0 ? 'missing' : 'deleted';
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        typeof error.driverError === 'object' &&
        error.driverError !== null &&
        'code' in error.driverError &&
        error.driverError.code === '23503'
      ) {
        throw new ConflictException(
          'A product with active stock reservations cannot be deleted',
        );
      }
      throw error;
    }
  }
}
