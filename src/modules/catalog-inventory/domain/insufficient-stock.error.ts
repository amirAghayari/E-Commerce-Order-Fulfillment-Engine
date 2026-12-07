export class InsufficientStockError extends Error {
  constructor(readonly productId: string) {
    super(`Insufficient stock for product ${productId}`);
    this.name = 'InsufficientStockError';
  }
}
