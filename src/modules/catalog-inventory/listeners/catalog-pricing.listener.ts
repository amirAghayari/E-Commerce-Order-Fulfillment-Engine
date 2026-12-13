import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import type {
  CatalogPricesRequestedPayload,
  CatalogPricesResponse,
} from '../../../shared/events/event-payloads.js';
import { CatalogInventoryService } from '../application/catalog-inventory.service.js';

@Injectable()
export class CatalogPricingListener {
  constructor(private readonly catalogInventory: CatalogInventoryService) {}

  @OnEvent(EVENT_NAMES.CATALOG_PRICES_REQUESTED, { suppressErrors: false })
  async getProductPrices(
    request: CatalogPricesRequestedPayload,
  ): Promise<CatalogPricesResponse> {
    const products = await this.catalogInventory.findPrices(request.productIds);
    const foundProductIds = new Set(products.map(({ productId }) => productId));

    return {
      requestId: request.requestId,
      products,
      missingProductIds: request.productIds.filter(
        (productId) => !foundProductIds.has(productId),
      ),
    };
  }
}
