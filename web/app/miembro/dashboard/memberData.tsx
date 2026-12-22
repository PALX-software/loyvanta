"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { ApiError, apiFetch, clearToken, getToken, MEMBER_TOKEN_KEY } from "../../lib/api";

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

interface Resource<T> {
  data: T | null;
  failed: boolean;
  reload: () => void;
  isCurrentSession: () => boolean;
}

export function useMemberResource<T>(path: string, view = path): Resource<T> {
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; token: string; data: T | null } | null>(null);
  const key = `${view}:${attempt}`;

  useEffect(() => {
    const token = getToken(MEMBER_TOKEN_KEY);
    if (!token) {
      router.replace("/miembro");
      return;
    }

    const controller = new AbortController();
    apiFetch<T>(path, MEMBER_TOKEN_KEY, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
    })
      .then((data) => {
        if (!controller.signal.aborted) setResult({ key, token, data });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401 && getToken(MEMBER_TOKEN_KEY) === token) {
          clearToken(MEMBER_TOKEN_KEY);
          router.replace("/miembro");
          return;
        }
        setResult({ key, token, data: null });
      });
    return () => controller.abort();
  }, [path, key, router]);

  const current = result?.key === key ? result : null;
  return {
    data: current?.data ?? null,
    failed: current?.data === null,
    isCurrentSession: () => current?.token === getToken(MEMBER_TOKEN_KEY),
    reload: () => setAttempt((n) => n + 1),
  };
}

// El saldo, el nivel de la cabecera y los cupones se actualizan juntos.
export const WalletContext = createContext<Resource<WalletData> | null>(null);

export function useWallet() {
  const resource = useContext(WalletContext);
  if (!resource) throw new Error("Falta el contexto de billetera");
  return resource;
}

export function LoadingState({ resource, label }: { resource: Resource<unknown>; label: string }) {
  if (!resource.failed) return <p role="status" className="text-sm text-mp-navy/70">Cargando {label}…</p>;
  return (
    <div role="alert" className="text-sm text-mp-navy">
      No pudimos cargar {label}.{" "}
      <button type="button" onClick={resource.reload} className="font-bold underline">Reintentar</button>
    </div>
  );
}
