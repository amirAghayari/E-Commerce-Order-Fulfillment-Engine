export interface StockReservationItem {
  productId: string;
  quantity: number;
}

export type ReserveStockResult =
  'reserved' | 'already-reserved' | 'different-reservation' | 'released';
