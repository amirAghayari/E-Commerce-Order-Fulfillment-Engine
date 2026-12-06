export const PRODUCT_PRICING_PORT = Symbol('PRODUCT_PRICING_PORT');

export interface ProductPricingPort {
  getUnitPrices(
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, number>>;
}
