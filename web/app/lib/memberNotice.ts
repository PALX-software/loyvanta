"use client";

import { useEffect, useState } from "react";
import { ApiError, apiFetch } from "./api";

/**
 * Fecha del texto de `/aviso-de-privacidad/socios`: cámbiala cada vez que cambie el texto. El aviso
 * y el registro se abren cuando la API publica esta misma versión (MEMBER_NOTICE_VERSION).
 */
export const NOTICE_TEXT_VERSION = "2026-12-24";

type NoticeState = "loading" | "failed" | "closed" | "changed" | "open";

/** `open`: publicado, y es el texto de esta web. `changed`: publicado con otra versión, así que no se puede registrar a nadie con este texto. */
export function useMemberNotice(): { state: NoticeState; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<NoticeState>("loading");
  useEffect(() => {
    const controller = new AbortController();
    apiFetch<{ version: string | null }>("/public/member-notice", "", { signal: controller.signal })
      .then(({ version }) => setState(!version ? "closed" : version === NOTICE_TEXT_VERSION ? "open" : "changed"))
      .catch((err) => {
        if (controller.signal.aborted) return;
        // Una API anterior al aviso no tiene esta ruta.
        setState(err instanceof ApiError && err.status === 404 ? "closed" : "failed");
      });
    return () => controller.abort();
  }, [attempt]);
  return { state, retry: () => { setState("loading"); setAttempt((n) => n + 1); } };
}
