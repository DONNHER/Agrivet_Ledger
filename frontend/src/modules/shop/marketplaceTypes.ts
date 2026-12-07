export interface MarketplaceStore {
  id: string;
  name: string;
  description: string | null;
  address: string;
  latitude: number | null;
  longitude: number | null;
  contact: string | null;
}

export interface MarketplaceListing {
  id: string;
  name: string;
  description: string | null;
  unit_name: string;
  price: number;
  stock: number;
  active: boolean;
  store_id: string;
  store_name: string;
  store_description: string;
  store_address: string;
  store_latitude: number | null;
  store_longitude: number | null;
  store_contact: string | null;
}

export type MarketplaceOrderStatus = 'pending' | 'accepted' | 'declined' | 'completed' | 'cancelled';

export interface MarketplaceOrder {
  id: string;
  listing_id: string;
  product_name: string;
  unit_name: string;
  quantity: number;
  unit_price: number;
  total: number;
  status: MarketplaceOrderStatus;
  buyer_name: string;
  created_at: string;
  store_id: string;
  store_name: string;
  store_address: string;
  store_latitude: number | null;
  store_longitude: number | null;
  store_contact: string | null;
}

export const marketplaceOrderLabels: Record<MarketplaceOrderStatus, string> = {
  pending: 'Awaiting seller',
  accepted: 'Accepted',
  declined: 'Declined',
  completed: 'Picked up',
  cancelled: 'Cancelled',
};
