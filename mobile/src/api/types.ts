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
  isElite: boolean;
  activeCoupons: WalletCoupon[];
}

export type PaymentProvider = "mercadopago" | "stripe";

// GET /member/elite
export interface SubscriptionData {
  status: "NONE" | "ACTIVE" | "CANCELED" | "PAST_DUE";
  isElite: boolean;
  renewsAt: string | null;
  cancelAtPeriodEnd: boolean;
  canResume: boolean;
  provider: PaymentProvider | null;
  pendingCheckout: { provider: PaymentProvider; url: string } | null;
  /** Total mensual que se cobra, con IVA incluido. */
  priceMxn: number;
  /** Precio antes de IVA (solo para el desglose). */
  priceBaseMxn?: number;
  providers: Record<PaymentProvider, boolean>;
  defaultProvider: PaymentProvider;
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
  pointsPerUnit: number;
  latitude: number | null;
  longitude: number | null;
  distanceMeters: number | null;
}

export interface CheckinResult {
  checkedIn: boolean;
  reason?: "NO_STORES_WITH_LOCATION" | "OUT_OF_RANGE" | "COOLDOWN";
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

/** Points-for-coupon reward from GET /wallet/rewards (only rewards the member has not claimed). */
export interface Reward {
  id: string;
  title: string;
  description: string;
  expiresAt: string;
  store: string | null;
  pointsCost: number;
  pointsToUnlock: number;
  unlocked: boolean;
}

export interface ClaimRewardResult {
  id: string;
  couponId: string;
  points: number;
  tier: Tier;
}
