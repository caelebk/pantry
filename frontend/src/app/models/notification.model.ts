export type DigestFrequency = 'daily' | 'weekly';

export interface NotificationPreferences {
  id: string | null;
  userId: string;
  kitchenId: string;
  digestEnabled: boolean;
  digestFrequency: DigestFrequency;
  digestHour: number;
  expiryWindowDays: number;
  includeTonightDinner: boolean;
  lastSentAt: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface UpdateNotificationPreferencesRequest {
  digestEnabled?: boolean;
  digestFrequency?: DigestFrequency;
  digestHour?: number;
  expiryWindowDays?: number;
  includeTonightDinner?: boolean;
}

export interface DigestExpiringItem {
  id: string;
  label: string;
  quantity: number;
  unitName: string;
  unitShortName: string;
  locationName: string;
  expirationDate: string;
  daysUntilExpiry: number;
}

export interface DigestMeal {
  id: string;
  mealType: string;
  recipeId: string | null;
  recipeName: string;
  plannedDate: string;
  servings: number | null;
  prepTimeMinutes: number | null;
  cooked: boolean;
}

export interface DigestPreview {
  kitchenId: string;
  kitchenName: string;
  generatedAt: string;
  expiryWindowDays: number;
  includeTonightDinner: boolean;
  expiringItems: DigestExpiringItem[];
  tonightMeals: DigestMeal[];
  subject: string;
  textBody: string;
  hasContent: boolean;
}

export interface SendTestDigestResponse {
  sent: boolean;
  preview: DigestPreview;
}
