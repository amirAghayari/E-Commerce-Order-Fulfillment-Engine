import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { EventsModule } from '../../../shared/events/events.module.js';
import { CatalogInventoryService } from '../../catalog-inventory/application/catalog-inventory.service.js';
import { CatalogPricingListener } from '../../catalog-inventory/listeners/catalog-pricing.listener.js';
import { CatalogPricingAdapter } from './catalog-pricing.adapter.js';

describe('CatalogPricingAdapter', () => {
  const productId = '8e3f151d-5484-4eb9-b5a3-4f82bb50dc01';

  it('synchronously returns the authoritative price through the event contract', async () => {
    const catalogInventory = {
      findPrices: vi
        .fn()
        .mockResolvedValue([{ productId, unitPriceMinor: 1250 }]),
    };
    const moduleRef = await Test.createTestingModule({
      imports: [EventsModule],
      providers: [
        CatalogPricingListener,
        CatalogPricingAdapter,
        { provide: CatalogInventoryService, useValue: catalogInventory },
      ],
    }).compile();
    await moduleRef.init();

    try {
      const adapter = moduleRef.get(CatalogPricingAdapter);
      await expect(adapter.getUnitPrices([productId])).resolves.toEqual(
        new Map([[productId, 1250]]),
      );
      expect(catalogInventory.findPrices).toHaveBeenCalledWith([productId]);
    } finally {
      await moduleRef.close();
    }
  });

  it('rejects the request when Catalog reports a missing product', async () => {
    const catalogInventory = {
      findPrices: vi.fn().mockResolvedValue([]),
    };
    const moduleRef = await Test.createTestingModule({
      imports: [EventsModule],
      providers: [
        CatalogPricingListener,
        CatalogPricingAdapter,
        { provide: CatalogInventoryService, useValue: catalogInventory },
      ],
    }).compile();
    await moduleRef.init();

    try {
      const adapter = moduleRef.get(CatalogPricingAdapter);
      await expect(adapter.getUnitPrices([productId])).rejects.toBeInstanceOf(
        NotFoundException,
      );
    } finally {
      await moduleRef.close();
    }
  });
});
