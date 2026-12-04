import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: 'postgres',

      url: process.env.DATABASE_URL,

      autoLoadEntities: true,

      synchronize: false,

      migrationsRun: false,

      logging: process.env.NODE_ENV === 'development',
    }),
  ],
})
export class DatabaseModule {}
