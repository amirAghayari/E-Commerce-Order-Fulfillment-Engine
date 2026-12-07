export class ProductNotFoundError extends Error {
  constructor(readonly productId: string) {
    super(`Product ${productId} was not found`);
    this.name = 'ProductNotFoundError';
  }
}
