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
  pointsCost: number;
  pointsToUnlock: number;
  unlocked: boolean;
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
  validUntil: string;
  nextTier: string | null;
  pointsToNext: number;
  isElite: boolean;
  activeCoupons: WalletCoupon[];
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
