import { RestaurantDeliveryProviderDTO } from './delivery-provider.model';
import { DiningOrderDTO, OrderType } from './dining.model';

export type FulfillmentStatus = 'available' | 'unavailable' | 'unspecified';

export interface FulfillmentOptionDTO {
  status: FulfillmentStatus;
  inferred: boolean;
}

export interface RestaurantFulfillmentDTO {
  restaurant: FulfillmentOptionDTO;
  takeout: FulfillmentOptionDTO;
  delivery: FulfillmentOptionDTO;
}

export interface RestaurantDTO {
  id: string;
  name: string;
  archived: boolean;
  dishCount: number;
  orderCount: number;
  lastOrderedOn: string | null;
  fulfillment?: RestaurantFulfillmentDTO;
  offersDirectDelivery?: boolean;
  directDeliveryFeeCents?: number | null;
  directDeliveryUrl?: string | null;
  deliveryProviders?: RestaurantDeliveryProviderDTO[];
  lastDeliveryProviderId?: string | null;
  lastDeliveryWasDirect?: boolean;
}

export interface RestaurantDishDTO {
  id: string;
  restaurantId: string;
  name: string;
  archived: boolean;
  prices: Partial<Record<OrderType, number>>;
  providerPrices?: Record<string, number>;
}

export interface CreateRestaurantDTO {
  name: string;
}

export interface UpdateRestaurantDTO {
  name?: string;
  offersDineIn?: boolean | null;
  offersTakeout?: boolean | null;
  offersDelivery?: boolean | null;
  offersDirectDelivery?: boolean;
  directDeliveryFeeCents?: number | null;
  directDeliveryUrl?: string | null;
}

export interface CreateRestaurantDishDTO {
  name: string;
  prices?: Partial<Record<OrderType, number>>;
  providerPrices?: Record<string, number>;
}

export interface UpdateRestaurantDishDTO {
  name?: string;
  prices?: Partial<Record<OrderType, number | null>>;
  providerPrices?: Record<string, number | null>;
}

export interface RestaurantOrderSummaryDTO extends DiningOrderDTO {
  mealPlanId: string;
  plannedDate: string;
  mealType: string;
}
