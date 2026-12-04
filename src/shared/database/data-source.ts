import 'dotenv/config';

import { DataSource } from 'typeorm';

const dataSource = new DataSource({
  type: 'postgres',

  url: process.env.DATABASE_URL,

  entities: ['src/modules/**/*.entity.ts'],

  migrations: ['src/shared/database/migrations/*.ts'],

  synchronize: false,

  migrationsRun: false,

  logging: process.env.NODE_ENV === 'development',
});

export default dataSource;
