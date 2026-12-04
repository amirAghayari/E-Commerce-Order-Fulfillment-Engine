import { Redis } from 'ioredis';

export const REDIS_CLIENT = 'REDIS_CLIENT';

export const redisProvider = {
  provide: REDIS_CLIENT,

  useFactory: () => {
    return new Redis(process.env.REDIS_URL!, {
      maxRetriesPerRequest: null,
    });
  },
};
