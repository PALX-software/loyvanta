"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { textLink } from "../components/portal/styles";
import { ApiError, apiFetch } from "./api";
import { clearSession, loginPath, readSession, tokenKey, type Role } from "./session";

export interface Resource<T> {
  data: T | null;
  /** Lo último que se cargó: sigue ahí mientras se recarga o si la recarga falla. */
  last: T | null;
  failed: boolean;
  /** Mensaje del servidor cuando la carga falló con una respuesta HTTP. */
  error: ApiError | null;
  reload: () => void;
  isCurrentSession: () => boolean;
}

/**
 * Carga `path` con la sesión del rol. Descarta respuestas de una sesión anterior y,
 * si el servidor rechaza la sesión, la cierra para que el portal vuelva al inicio de sesión.
 */
export function useApiResource<T>(role: Role, path: string, view = path): Resource<T> {
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; view: string; token: string; data: T | null; last: T | null; error: ApiError | null } | null>(null);
  const key = `${view}:${attempt}`;

  useEffect(() => {
    const token = readSession(role);
    if (!token) {
      router.replace(loginPath(role));
      return;
    }

    const controller = new AbortController();
    apiFetch<T>(path, tokenKey(role), {
      cache: "no-store",
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
    })
      .then((data) => {
        if (!controller.signal.aborted && readSession(role) === token) setResult({ key, view, token, data, last: data, error: null });
      })
      .catch((error) => {
        if (controller.signal.aborted || readSession(role) !== token) return;
        if (role === "member" && error instanceof ApiError && error.status === 403) {
          // Ninguna consulta del miembro responde 403 por reglas de negocio.
          clearSession(role);
          return;
        }
        setResult((prev) => ({
          key, view, token, data: null,
          last: prev?.view === view && prev.token === token ? prev.last : null,
          error: error instanceof ApiError ? error : null,
        }));
      });
    return () => controller.abort();
  }, [role, path, view, key, router]);

  const current = result?.key === key ? result : null;
  return {
    data: current?.data ?? null,
    last: result?.view === view ? result.last : null,
    failed: current?.data === null,
    error: current?.error ?? null,
    isCurrentSession: () => current?.token === readSession(role),
    reload: () => setAttempt((n) => n + 1),
  };
}

export function LoadingState({
  resource,
  label,
  className = "text-lv-on-surface-variant",
}: {
  resource: Pick<Resource<unknown>, "failed" | "reload">;
  label: string;
  className?: string;
}) {
  if (!resource.failed) return <p role="status" className={`text-body-md ${className}`}>Cargando {label}…</p>;
  return (
    <div role="alert" className={`text-body-md ${className}`}>
      No pudimos cargar {label}.{" "}
      <button type="button" onClick={resource.reload} className={`${textLink} underline`}>Reintentar</button>
    </div>
  );
}
