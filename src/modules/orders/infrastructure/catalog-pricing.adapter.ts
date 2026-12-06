import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { EventBusService } from '../../../shared/events/event-bus.service.js';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import { ProductPricingPort } from '../application/ports/product-pricing.port.js';

const MAX_POSTGRES_INTEGER = 2_147_483_647;

@Injectable()
export class CatalogPricingAdapter implements ProductPricingPort {
  constructor(private readonly eventBus: EventBusService) {}

  async getUnitPrices(
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, number>> {
    const requestedIds = [...new Set(productIds)];
    if (requestedIds.length === 0) {
      return new Map();
    }

    const requestId = randomUUID();
    const response = await this.eventBus.request(
      EVENT_NAMES.CATALOG_PRICES_REQUESTED,
      {
        eventId: requestId,
        occurredAt: new Date().toISOString(),
        requestId,
        productIds: requestedIds,
      },
    );

    if (response.requestId !== requestId) {
      throw new Error('Catalog pricing response has a mismatched requestId');
    }

    const requestedIdSet = new Set(requestedIds);
    const prices = new Map<string, number>();
    for (const product of response.products) {
      if (
        !requestedIdSet.has(product.productId) ||
        prices.has(product.productId) ||
        !Number.isSafeInteger(product.unitPriceMinor) ||
        product.unitPriceMinor < 0 ||
        product.unitPriceMinor > MAX_POSTGRES_INTEGER
      ) {
        throw new Error('Catalog returned an invalid product price');
      }

      prices.set(product.productId, product.unitPriceMinor);
    }

    const missingIds = new Set(response.missingProductIds);
    if (
      missingIds.size !== response.missingProductIds.length ||
      [...missingIds].some(
        (productId) => !requestedIdSet.has(productId) || prices.has(productId),
      )
    ) {
      throw new Error('Catalog returned an invalid missing-product list');
    }

    if (missingIds.size > 0) {
      throw new NotFoundException(
        `Products not found: ${[...missingIds].join(', ')}`,
      );
    }

    if (prices.size !== requestedIdSet.size) {
      throw new Error('Catalog pricing response did not include every product');
    }

    return prices;
  }
}
