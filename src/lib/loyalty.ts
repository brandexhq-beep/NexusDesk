import type { Customer, AppSettings } from '../types';

export interface LoyaltyExpiryInfo {
  isEnabled: boolean;
  hasPoints: boolean;
  daysRemaining: number | null;
  isExpiringSoon: boolean;
  isExpired: boolean;
  expiryDate: Date | null;
  pointsValueCurrency: number;
}

export function getLoyaltyExpiryInfo(
  customer: Customer | null | undefined,
  settings: AppSettings | null | undefined
): LoyaltyExpiryInfo {
  if (!customer) {
    return {
      isEnabled: false,
      hasPoints: false,
      daysRemaining: null,
      isExpiringSoon: false,
      isExpired: false,
      expiryDate: null,
      pointsValueCurrency: 0,
    };
  }

  const isEnabled = Boolean(
    settings?.loyalty_enabled !== false && settings?.loyalty_expiry_enabled
  );
  const points = customer.loyalty_points || 0;
  const hasPoints = points > 0;
  const conversionRate = settings?.loyalty_conversion_rate || 10;
  const pointsValueCurrency = Math.round((points / conversionRate) * 100) / 100;

  if (!isEnabled || !hasPoints) {
    return {
      isEnabled,
      hasPoints,
      daysRemaining: null,
      isExpiringSoon: false,
      isExpired: false,
      expiryDate: null,
      pointsValueCurrency,
    };
  }

  const expiryDays = settings?.loyalty_expiry_days || 30;

  let baseTime = Date.now();
  if (typeof customer.loyalty_points_updated_at === 'number' && customer.loyalty_points_updated_at > 0) {
    baseTime = customer.loyalty_points_updated_at;
  } else if (typeof customer.created_at === 'number' && customer.created_at > 0) {
    baseTime = customer.created_at;
  } else if (customer.created_at) {
    const parsed = new Date(customer.created_at).getTime();
    if (!isNaN(parsed)) baseTime = parsed;
  }

  const expiryTime = baseTime + expiryDays * 24 * 60 * 60 * 1000;
  const diffMs = expiryTime - Date.now();
  const daysRemaining = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
  const isExpired = daysRemaining <= 0;
  const isExpiringSoon = daysRemaining > 0 && daysRemaining <= 3;

  return {
    isEnabled: true,
    hasPoints: true,
    daysRemaining,
    isExpiringSoon,
    isExpired,
    expiryDate: new Date(expiryTime),
    pointsValueCurrency,
  };
}

export function generateLoyaltyNudgeMessage(
  customer: Customer,
  settings: AppSettings,
  expiryInfo: LoyaltyExpiryInfo
): string {
  const cafeName = settings.cafe_name || 'Sara Gaming Zone';
  const currencyStr = settings.currency_symbol || '₹';
  const daysText =
    expiryInfo.daysRemaining === 1
      ? '1 day'
      : `${expiryInfo.daysRemaining || 3} days`;

  const lines: string[] = [
    `⭐ *${cafeName} - Loyalty Points Alert!*`,
    `─────────────────────────────`,
    `Hey *${customer.name}*! 👋`,
    ``,
    `You have *${customer.loyalty_points} Loyalty Points* (worth *${currencyStr}${expiryInfo.pointsValueCurrency.toFixed(2)}* discount) set to expire in *${daysText}*! ⏳`,
    ``,
    `🕹️ Don't let your hard-earned rewards expire! Visit us today to redeem your points on any console session or snack order.`,
    `─────────────────────────────`,
    `🎮 *${cafeName}*`,
  ];

  if (settings.google_review_url) {
    lines.push(`🌟 Check out our latest games & reviews: ${settings.google_review_url}`);
  }

  return lines.join('\n');
}
