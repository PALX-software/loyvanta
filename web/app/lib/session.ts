"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";

export const ADMIN_TOKEN_KEY = "loyvanta_admin_token";
export const RETAILER_TOKEN_KEY = "loyvanta_retailer_token";
export const MEMBER_TOKEN_KEY = "loyvanta_member_token";

export type Role = "member" | "retailer" | "admin";

const ROLES: Record<Role, { tokenKey: string; loginPath: string }> = {
  member: { tokenKey: MEMBER_TOKEN_KEY, loginPath: "/miembro" },
  retailer: { tokenKey: RETAILER_TOKEN_KEY, loginPath: "/comercio" },
  admin: { tokenKey: ADMIN_TOKEN_KEY, loginPath: "/admin" },
};

// El evento storage solo llega a las demás pestañas; este avisa a la pestaña actual.
const SESSION_CHANGED = "loyvanta:session-changed";

export function getToken(key: string) {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function setToken(key: string, value: string) {
  localStorage.setItem(key, value);
  window.dispatchEvent(new Event(SESSION_CHANGED));
}

export function clearToken(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Sin acceso al almacenamiento no hay sesión que borrar.
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SESSION_CHANGED));
}

export function roleForTokenKey(key: string): Role | null {
  return (Object.keys(ROLES) as Role[]).find((role) => ROLES[role].tokenKey === key) ?? null;
}

export function tokenKey(role: Role) {
  return ROLES[role].tokenKey;
}

export function loginPath(role: Role) {
  return ROLES[role].loginPath;
}

export function readSession(role: Role) {
  return getToken(ROLES[role].tokenKey);
}

export function clearSession(role: Role) {
  clearToken(ROLES[role].tokenKey);
}

export function subscribeToSession(role: Role, notify: () => void) {
  const key = ROLES[role].tokenKey;
  function onStorage(event: StorageEvent) {
    if (event.key === key || event.key === null) notify();
  }
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", notify);
  window.addEventListener(SESSION_CHANGED, notify);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", notify);
    window.removeEventListener(SESSION_CHANGED, notify);
  };
}

/** Peticiones que modifican datos y siguen en curso, por clave de token. */
const pendingWrites = new Map<string, number>();

export function trackWrite(key: string) {
  pendingWrites.set(key, (pendingWrites.get(key) ?? 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const left = (pendingWrites.get(key) ?? 1) - 1;
    if (left > 0) pendingWrites.set(key, left);
    else pendingWrites.delete(key);
  };
}

/** Sesiones cerradas mientras el resultado de una operación seguía sin confirmar. */
const verifyPending = new Set<string>();

export function markVerifyPending(key: string) {
  verifyPending.add(key);
}

export function hasPendingWrites(role: Role) {
  return (pendingWrites.get(ROLES[role].tokenKey) ?? 0) > 0;
}

/** Indica (una sola vez) si el inicio de sesión debe pedir verificar una operación. */
function takeVerifyNotice(role: Role) {
  const key = ROLES[role].tokenKey;
  const marked = verifyPending.delete(key);
  return hasPendingWrites(role) || marked;
}

/**
 * Sesión del rol en esta pestaña. Devuelve `true` solo mientras siga vigente la misma sesión
 * con la que se abrió la vista; si se cierra, vence o cambia de cuenta (aquí o en otra pestaña),
 * redirige al inicio de sesión del rol.
 */
export function useRoleSession(role: Role) {
  const router = useRouter();
  const [initialSession] = useState(() => readSession(role));
  const session = useSyncExternalStore<string | null | undefined>(
    (notify) => subscribeToSession(role, notify),
    () => readSession(role),
    () => undefined
  );
  const active = !!session && session === initialSession;

  useEffect(() => {
    if (session === undefined || active) return;
    // Si una operación seguía en curso, su resultado ya no se mostrará: pide verificarlo.
    router.replace(takeVerifyNotice(role) ? `${loginPath(role)}?verificar=1` : loginPath(role));
  }, [session, active, role, router]);

  return active;
}

function subscribeToLocation() {
  return () => {};
}

/** Indica si el inicio de sesión se abrió tras perder la sesión con una operación en curso. */
export function useVerifyNotice() {
  return useSyncExternalStore(
    subscribeToLocation,
    () => new URLSearchParams(window.location.search).has("verificar"),
    () => false
  );
}
