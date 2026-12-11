import {
  Controller,
  Get,
  Inject,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { Redis } from 'ioredis';
import { REDIS_CLIENT } from '../../shared/redis/redis.provider.js';

type DependencyStatus = 'up' | 'down';

@Controller('health')
export class HealthController {
  constructor(
    private readonly dataSource: DataSource,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  @Get()
  async check(): Promise<{
    status: 'ok';
    dependencies: { database: 'up'; redis: 'up' };
  }> {
    const [database, redis] = await Promise.all([
      this.checkDependency(() => this.dataSource.query('SELECT 1')),
      this.checkDependency(() => this.redis.ping()),
    ]);

    if (database !== 'up' || redis !== 'up') {
      throw new ServiceUnavailableException({
        status: 'error',
        dependencies: { database, redis },
      });
    }

    return { status: 'ok', dependencies: { database, redis } };
  }

  private async checkDependency(
    check: () => Promise<unknown>,
  ): Promise<DependencyStatus> {
    let timeout: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        check(),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () => reject(new Error('Health check timed out')),
            2000,
          );
        }),
      ]);
      return 'up';
    } catch {
      return 'down';
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }
}
