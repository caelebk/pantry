import { Item, ItemTimeStatus } from '@models/items.model';

/** Number of days ahead that counts as "expiring soon" across the app. */
export const EXPIRING_SOON_DAYS = 7;

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function isExpired(item: Item): boolean {
  if (!item.expirationDate || item.quantity <= 0) return false;
  return startOfLocalDay(new Date(item.expirationDate)) < startOfLocalDay(new Date());
}

export function isOutOfStock(item: Item): boolean {
  return item.quantity <= 0;
}

export function isExpiringSoon(item: Item, days = EXPIRING_SOON_DAYS): boolean {
  if (!item.expirationDate || item.quantity <= 0) return false;
  const today = startOfLocalDay(new Date());
  const thresholdDate = new Date(today);
  thresholdDate.setDate(today.getDate() + days);

  const expirationDate = startOfLocalDay(new Date(item.expirationDate));
  return expirationDate >= today && expirationDate <= thresholdDate;
}

export function itemProgress(item: Item): number {
  if (!item.expirationDate) return 0;
  const startDate = new Date(item.purchaseDate);
  const currentDate = new Date();
  const endDate = new Date(item.expirationDate);
  if (endDate.getTime() <= startDate.getTime()) return 100;
  const progressPercentage =
    ((currentDate.getTime() - startDate.getTime()) / (endDate.getTime() - startDate.getTime())) *
    100;
  return Math.min(100, Math.max(0, progressPercentage));
}

export function sortItemsByExpirationDate(items: Item[]): Item[] {
  return [...items].sort((a: Item, b: Item) => {
    if (!a.expirationDate && !b.expirationDate) return 0;
    if (!a.expirationDate) return 1;
    if (!b.expirationDate) return -1;
    return new Date(a.expirationDate).getTime() - new Date(b.expirationDate).getTime();
  });
}

export function getTimeDifferenceString(date1: Date, date2: Date): string {
  const d1 = new Date(date1.getFullYear(), date1.getMonth(), date1.getDate());
  const d2 = new Date(date2.getFullYear(), date2.getMonth(), date2.getDate());

  const diffMs = d2.getTime() - d1.getTime();
  const absDiffDays = Math.floor(Math.abs(diffMs) / (1000 * 60 * 60 * 24));
  const isExpired = diffMs < 0;
  const daysInAYear = 365;
  const daysInAMonth = 30;

  if (absDiffDays === 0) {
    return isExpired ? 'Expired today' : 'Today';
  }

  let result: string;
  if (absDiffDays >= daysInAYear) {
    const years = Math.floor(absDiffDays / daysInAYear);
    result = `${years} year${years > 1 ? 's' : ''}`;
  } else if (absDiffDays >= daysInAMonth) {
    const months = Math.floor(absDiffDays / daysInAMonth);
    result = `${months} month${months > 1 ? 's' : ''}`;
  } else {
    result = `${absDiffDays} day${absDiffDays !== 1 ? 's' : ''}`;
  }

  return isExpired ? `${result} expired` : `${result} left`;
}

export function getItemTimeStatus(item: Item): ItemTimeStatus {
  if (!item.expirationDate) {
    return { label: 'No Expiration', isExpired: false, isClose: false };
  }
  const today = startOfLocalDay(new Date());
  const expirationDate = startOfLocalDay(new Date(item.expirationDate));
  const diffMs = expirationDate.getTime() - today.getTime();

  const label = getTimeDifferenceString(today, expirationDate);
  const isExpiredItem = diffMs < 0;
  // "Close" matches the isExpiringSoon window
  const isClose = !isExpiredItem && diffMs <= EXPIRING_SOON_DAYS * 24 * 60 * 60 * 1000;

  return { label, isExpired: isExpiredItem, isClose };
}
