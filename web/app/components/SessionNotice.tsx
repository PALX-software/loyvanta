"use client";

import { useVerifyNotice } from "../lib/session";

/** Aviso en el inicio de sesión cuando la sesión se cerró con una operación en curso. */
export default function SessionNotice() {
  const show = useVerifyNotice();
  if (!show) return null;
  return (
    <p role="alert" className="mt-4 rounded-lg bg-mp-gold/15 px-3 py-2 text-xs font-semibold text-mp-gold-dark">
      Tu sesión se cerró mientras se procesaba una operación. Al volver a entrar, revisa si se completó antes de repetirla.
    </p>
  );
}
