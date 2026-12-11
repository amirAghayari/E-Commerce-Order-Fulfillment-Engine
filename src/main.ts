import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule, ObserveInstrument } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
    logger: new ConsoleLogger({
      json: true,
      logLevels: ['log', 'warn', 'error', 'fatal'],
      redact: ['password', 'authorization'],
    }),
  });
  app.enableShutdownHooks();

  const config = new DocumentBuilder()
    .setTitle('E-Commerce Order Fulfillment Engine API')
    .setDescription(
      'API for product catalog, inventory, order creation, and wallet funding and order payments. Wallet and payment demo endpoints are available only in development and test environments.',
    )
    .setVersion('0.0.1')
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('/api/docs', app, document);

  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
