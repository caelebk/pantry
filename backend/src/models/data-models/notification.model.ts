export type DigestFrequency = 'daily' | 'weekly';

export interface NotificationPreferencesDTO {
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

export interface UpdateNotificationPreferencesDTO {
  digestEnabled?: boolean;
  digestFrequency?: DigestFrequency;
  digestHour?: number;
  expiryWindowDays?: number;
  includeTonightDinner?: boolean;
}

export interface DigestExpiringItemDTO {
  id: string;
  label: string;
  quantity: number;
  unitName: string;
  unitShortName: string;
  locationName: string;
  expirationDate: string;
  daysUntilExpiry: number;
}

export interface DigestMealDTO {
  id: string;
  mealType: string;
  recipeId: string | null;
  recipeName: string;
  plannedDate: string;
  servings: number | null;
  prepTimeMinutes: number | null;
  cooked: boolean;
}

export interface DigestPreviewDTO {
  kitchenId: string;
  kitchenName: string;
  generatedAt: string;
  expiryWindowDays: number;
  includeTonightDinner: boolean;
  expiringItems: DigestExpiringItemDTO[];
  tonightMeals: DigestMealDTO[];
  subject: string;
  textBody: string;
  hasContent: boolean;
}

export interface SendTestDigestResponseDTO {
  sent: boolean;
  preview: DigestPreviewDTO;
}

export interface RunDueDigestsSummaryDTO {
  checkedCount: number;
  sentCount: number;
  skippedCount: number;
}
