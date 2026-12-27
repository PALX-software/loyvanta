export type Tier = "SILVER" | "GOLD" | "PLATINUM";
export type CouponType = "DISCOUNT" | "CASHBACK" | "PERK";
export type CouponStatus = "ACTIVE" | "REDEEMED" | "EXPIRED";

/** Plaza tal como la publica GET /public/plazas: solo datos públicos. */
export interface PublicPlaza {
  id: string;
  slug: string;
  name: string;
  city: string | null;
  logoUrl: string | null;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  /** Plaza de la cuenta: cada plaza tiene sus propias cuentas y saldos. */
  plaza?: PublicPlaza;
}

export interface WalletCoupon {
  id: string;
  couponId: string;
  title: string;
  description: string;
  type: CouponType;
  value: string;
  store: string | null;
  expiresAt: string;
}

export interface WalletData {
  memberCode: string;
  name: string;
  tier: Tier;
  points: number;
  nextTier: Tier | null;
  pointsToNext: number;
  // La membresía no vence: se muestra memberSince; validUntil ya no se muestra.
  memberSince?: string | null;
  validUntil: string;
  activeCoupons: WalletCoupon[];
}

export interface HistoryItem {
  id: string;
  amount: number;
  type: "EARN" | "REDEEM";
  description: string;
  store: string | null;
  amountSpent: number | null;
  createdAt: string;
}

export interface Store {
  id: string;
  name: string;
  category: string;
  logoUrl: string | null;
  location: string | null;
  tagline: string | null;
  /** Una versión anterior de la API no lo envía. */
  perks?: string[];
  pointsPerUnit: number;
  latitude: number | null;
  longitude: number | null;
  distanceMeters: number | null;
}

export interface CheckinResult {
  checkedIn: boolean;
  reason?: "NO_STORES_WITH_LOCATION" | "OUT_OF_RANGE" | "COOLDOWN" | "DAILY_LIMIT";
  store?: { id: string; name: string };
  nearestStore?: { name: string; distanceMeters: number };
  distanceMeters?: number;
  pointsEarned?: number;
  totalPoints?: number;
  tier?: Tier;
}

export interface CatalogCoupon {
  id: string;
  status: CouponStatus;
  redeemedAt: string | null;
  title: string;
  description: string;
  type: CouponType;
  value: string;
  store: string | null;
  expiresAt: string;
}

/** POST /coupons/:id/code: the one-time code the store reads. */
export interface CouponCode {
  code: string;
  expiresInSeconds: number;
}

/** GET /coupons/:id: asked while the code is on screen. */
export interface CouponState {
  status: string;
  /** Store that read the code. */
  store: string | null;
}

/** Coupon or retailer promotion offered for points by GET /wallet/rewards (only rewards the member has not claimed). */
export interface Reward {
  id: string;
  title: string;
  description: string;
  expiresAt: string;
  store: string | null;
  /** Lo que se recibe («20%», «1 café»); null en promociones antiguas de locatarios y ausente en API anteriores. */
  value?: string | null;
  pointsCost: number;
  pointsToUnlock: number;
  unlocked: boolean;
  /** Campaña de la plaza de la que forma parte, mientras dura. Ausente en API anteriores. */
  campaign?: RewardCampaign | null;
}

export interface RewardCampaign {
  id: string;
  name: string;
  description: string;
  endsAt: string;
}

export interface ClaimRewardResult {
  id: string;
  couponId: string;
  points: number;
  tier: Tier;
}
