"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "./api";

/**
 * Fecha del texto de `/aviso-de-privacidad/socios`: cámbiala cada vez que cambie el texto. El aviso
 * y el registro se abren cuando la API publica esta misma versión (MEMBER_NOTICE_VERSION).
 */
export const NOTICE_TEXT_VERSION = "2026-12-24";

/** `open`: el aviso está publicado y es el que muestra esta versión de la web. */
export function useMemberNotice(): { state: "loading" | "failed" | "closed" | "open"; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<"loading" | "failed" | "closed" | "open">("loading");
  useEffect(() => {
    const controller = new AbortController();
    apiFetch<{ version: string | null }>("/public/member-notice", "", { signal: controller.signal })
      .then(({ version }) => setState(version === NOTICE_TEXT_VERSION ? "open" : "closed"))
      .catch(() => { if (!controller.signal.aborted) setState("failed"); });
    return () => controller.abort();
  }, [attempt]);
  return { state, retry: () => { setState("loading"); setAttempt((n) => n + 1); } };
}
