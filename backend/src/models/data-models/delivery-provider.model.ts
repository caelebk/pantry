export type SubscriptionStatus = 'none' | 'active' | 'expiring' | 'expired';

export interface DeliveryProviderDTO {
  id: string;
  name: string;
  subscriptionName: string | null;
  hasSubscription: boolean;
  subscriptionStartsOn: string | null;
  subscriptionExpiresOn: string | null;
  subscriptionAutoRenew: boolean;
  subscriptionStatus: SubscriptionStatus;
  subscriptionActive: boolean;
  defaultDeliveryFeeCents: number | null;
  defaultServiceFeePercent: number | null;
  archived: boolean;
  restaurantCount: number;
}

export interface CreateDeliveryProviderDTO {
  name: string;
  subscriptionName?: string | null;
  hasSubscription?: boolean;
  subscriptionStartsOn?: string | null;
  subscriptionExpiresOn?: string | null;
  subscriptionAutoRenew?: boolean;
  defaultDeliveryFeeCents?: number | null;
  defaultServiceFeePercent?: number | null;
}

export interface UpdateDeliveryProviderDTO {
  name?: string;
  subscriptionName?: string | null;
  hasSubscription?: boolean;
  subscriptionStartsOn?: string | null;
  subscriptionExpiresOn?: string | null;
  subscriptionAutoRenew?: boolean;
  defaultDeliveryFeeCents?: number | null;
  defaultServiceFeePercent?: number | null;
}

export interface RestaurantDeliveryProviderDTO {
  id: string;
  restaurantId: string;
  providerId: string;
  providerName: string;
  subscriptionName: string | null;
  subscriptionActive: boolean;
  subscriptionStatus: SubscriptionStatus;
  deliveryFeeCents: number | null;
  effectiveDeliveryFeeCents: number | null;
  waivedBySubscription: boolean;
  waiverMinSubtotalCents: number | null;
  menuUrl: string | null;
}

export interface UpsertRestaurantDeliveryProviderDTO {
  deliveryFeeCents?: number | null;
  waivedBySubscription?: boolean;
  waiverMinSubtotalCents?: number | null;
  menuUrl?: string | null;
}
