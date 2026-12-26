"use client";

import { useEffect, useState } from "react";
import { apiFetch, getToken } from "./api";

/** Plaza elegida por última vez en el inicio de sesión de socios (solo el identificador público). */
export const MEMBER_PLAZA_KEY = "loyvanta_member_plaza";

export interface PublicPlaza {
  id: string;
  slug: string;
  name: string;
  city: string | null;
  logoUrl: string | null;
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Plaza indicada en la dirección (`?plaza=slug`) o, si no hay, la recordada en este navegador. */
export function preferredPlaza(): string | null {
  if (typeof window === "undefined") return null;
  const fromUrl = new URLSearchParams(window.location.search).get("plaza");
  if (fromUrl && SLUG.test(fromUrl)) return fromUrl;
  try {
    const saved = localStorage.getItem(MEMBER_PLAZA_KEY);
    return saved && SLUG.test(saved) ? saved : null;
  } catch {
    return null;
  }
}

/** Lleva la plaza elegida de una pantalla a otra, para no preseleccionar una distinta. */
export function withPlaza(path: string, slug: string) {
  return slug ? `${path}?plaza=${encodeURIComponent(slug)}` : path;
}

export function rememberPlaza(slug: string) {
  try {
    localStorage.setItem(MEMBER_PLAZA_KEY, slug);
  } catch {
    // Sin almacenamiento, la persona vuelve a elegir su plaza la próxima vez.
  }
}

/** Plazas activas que se muestran en el inicio de sesión de socios. */
export function usePublicPlazas() {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ plazas: PublicPlaza[] | null; failed: boolean }>({ plazas: null, failed: false });

  useEffect(() => {
    const controller = new AbortController();
    apiFetch<PublicPlaza[]>("/public/plazas", "", { signal: controller.signal })
      .then((plazas) => setState({ plazas, failed: false }))
      .catch(() => {
        if (!controller.signal.aborted) setState({ plazas: null, failed: true });
      });
    return () => controller.abort();
  }, [attempt]);

  return { ...state, reload: () => setAttempt((n) => n + 1) };
}

/** Nombre de la plaza de la sesión, para el encabezado de cada portal. */
export function useSessionPlaza(tokenKey: string) {
  const [plaza, setPlaza] = useState<PublicPlaza | null>(null);
  useEffect(() => {
    if (!getToken(tokenKey)) return;
    const controller = new AbortController();
    apiFetch<PublicPlaza>("/auth/plaza", tokenKey, { signal: controller.signal })
      .then(setPlaza)
      .catch(() => {});
    return () => controller.abort();
  }, [tokenKey]);
  return plaza;
}
