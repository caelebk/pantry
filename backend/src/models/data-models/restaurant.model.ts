import { DiningOrderDTO, OrderType } from './dining.model.ts';

export interface RestaurantDTO {
  id: string;
  name: string;
  archived: boolean;
  dishCount: number;
  orderCount: number;
  lastOrderedOn: string | null;
}

export interface RestaurantDishDTO {
  id: string;
  restaurantId: string;
  name: string;
  archived: boolean;
  prices: Partial<Record<OrderType, number>>;
}

export interface CreateRestaurantDTO {
  name: string;
}

export interface UpdateRestaurantDTO {
  name: string;
}

export interface CreateRestaurantDishDTO {
  name: string;
  prices?: Partial<Record<OrderType, number>>;
}

export interface UpdateRestaurantDishDTO {
  name?: string;
  prices?: Partial<Record<OrderType, number>>;
}

export interface RestaurantOrderSummaryDTO extends DiningOrderDTO {
  mealPlanId: string;
  plannedDate: string;
  mealType: string;
}
