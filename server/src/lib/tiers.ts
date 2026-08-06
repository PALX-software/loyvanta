import { Tier } from "../types";

export const TIER_THRESHOLDS: Record<Tier, number> = {
  SILVER: 0,
  GOLD: 5000,
  PLATINUM: 15000,
};

const TIER_ORDER: Tier[] = ["SILVER", "GOLD", "PLATINUM"];

export function tierForPoints(points: number): Tier {
  let current: Tier = "SILVER";
  for (const tier of TIER_ORDER) {
    if (points >= TIER_THRESHOLDS[tier]) current = tier;
  }
  return current;
}

export function nextTierInfo(points: number, tier: Tier) {
  const currentIndex = TIER_ORDER.indexOf(tier);
  const next = TIER_ORDER[currentIndex + 1];
  if (!next) return { nextTier: null, pointsToNext: 0 };
  return { nextTier: next, pointsToNext: TIER_THRESHOLDS[next] - points };
}
