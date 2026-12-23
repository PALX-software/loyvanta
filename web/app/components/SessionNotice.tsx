"use client";

import { useState } from "react";
import { takeSessionClosedReason, useVerifyNotice } from "../lib/session";

/**
 * Avisos en el inicio de sesión: la sesión se cerró con una operación en curso, o el servidor
 * la cerró porque la plaza fue suspendida o no está activa.
 */
export default function SessionNotice() {
  const show = useVerifyNotice();
  const [closedReason] = useState(takeSessionClosedReason);
  return (
    <>
      {closedReason && (
        <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
          {closedReason}
        </p>
      )}
      {show && (
        <p role="alert" className="mt-4 rounded-lg bg-mp-gold/15 px-3 py-2 text-xs font-semibold text-mp-gold-dark">
          Tu sesión se cerró mientras se procesaba una operación. Al volver a entrar, revisa si se completó antes de repetirla.
        </p>
      )}
    </>
  );
}
