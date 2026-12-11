import { ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { REDIS_CLIENT } from '../../shared/redis/redis.provider.js';
import { HealthController } from './health.controller.js';

describe('HealthController', () => {
  it('reports database and Redis as healthy', async () => {
    const dataSource = {
      query: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
    };
    const redis = { ping: vi.fn().mockResolvedValue('PONG') };
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: DataSource, useValue: dataSource },
        { provide: REDIS_CLIENT, useValue: redis },
      ],
    }).compile();

    await expect(moduleRef.get(HealthController).check()).resolves.toEqual({
      status: 'ok',
      dependencies: { database: 'up', redis: 'up' },
    });
    await moduleRef.close();
  });

  it('returns 503 when a required dependency is unavailable', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        {
          provide: DataSource,
          useValue: { query: vi.fn().mockRejectedValue(new Error('database')) },
        },
        {
          provide: REDIS_CLIENT,
          useValue: { ping: vi.fn().mockResolvedValue('PONG') },
        },
      ],
    }).compile();

    await expect(
      moduleRef.get(HealthController).check(),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    await moduleRef.close();
  });
});
