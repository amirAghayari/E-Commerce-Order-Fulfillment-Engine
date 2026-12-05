import {
  Check,
  Column,
  Entity,
  PrimaryGeneratedColumn,
  VersionColumn,
} from 'typeorm';

@Entity('products')
// @check decorators are used to enforce constraints on the database level
@Check('CHK_products_available_stock_non_negative', '"available_stock" >= 0')
@Check('CHK_products_reserved_stock_non_negative', '"reserved_stock" >= 0')
@Check('CHK_products_price_minor_non_negative', '"price_minor" >= 0')
@Check('CHK_products_version_positive', '"version" > 0')
export class Product {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  name!: string;

  @Column({ name: 'price_minor', type: 'integer' })
  priceMinor!: number;

  @Column({ name: 'available_stock', type: 'integer', default: 0 })
  availableStock!: number;

  @Column({ name: 'reserved_stock', type: 'integer', default: 0 })
  reservedStock!: number;

  @VersionColumn({ type: 'integer', default: 1 })
  version!: number;
}
