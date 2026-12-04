import { Module } from '@nestjs/common';
import { redisProvider } from './redis.provider.js';

@Module({
  providers: [redisProvider],
  exports: [redisProvider],
})
export class RedisModule {}
