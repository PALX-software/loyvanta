"use client";

import { createContext, useContext } from "react";
import { LoadingState, useApiResource, type Resource } from "../../lib/resource";
import { clearSession } from "../../lib/session";

export { LoadingState };

export function clearMemberSession() {
  clearSession("member");
}

interface Benefit {
  id: string;
  title: string;
  description: string;
  store: string | null;
  expiresAt: string;
}

export interface Reward extends Benefit {
  /** Qué se recibe; las promociones antiguas de los locales solo tienen descripción. */
  value?: string | null;
  pointsCost: number;
  pointsToUnlock: number;
  unlocked: boolean;
  /** Campaña de la plaza de la que forma parte, mientras dura. */
  campaign?: RewardCampaign | null;
}

export interface RewardCampaign {
  id: string;
  name: string;
  description: string;
  endsAt: string;
}

export interface WalletCoupon extends Benefit {
  type: string;
  value: string;
}

export interface WalletData {
  memberCode: string;
  name: string;
  tier: string;
  points: number;
  // La membresía no vence: se muestra desde cuándo es socio. validUntil ya no se muestra.
  memberSince?: string | null;
  validUntil: string;
  nextTier: string | null;
  pointsToNext: number;
  activeCoupons: WalletCoupon[];
}

// «marzo de 2025»: mes y año desde los que la persona es socia, o null si no se conoce.
export function memberSinceLabel(iso: string | null | undefined) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("es-MX", { month: "long", year: "numeric" });
}

export function useMemberResource<T>(path: string, view = path): Resource<T> {
  return useApiResource<T>("member", path, view);
}

// El saldo, el nivel de la cabecera y los cupones se actualizan juntos.
export const WalletContext = createContext<Resource<WalletData> | null>(null);

export function useWallet() {
  const resource = useContext(WalletContext);
  if (!resource) throw new Error("Falta el contexto de billetera");
  return resource;
}

/** Hasta dos iniciales para el avatar del socio. */
export function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part.charAt(0).toUpperCase()).join("");
}
