"use client";

import { useEffect, useState } from "react";
import { clearSessionClosedReason, peekSessionClosedReason, useVerifyNotice } from "../lib/session";

/**
 * Avisos en el inicio de sesión: la sesión se cerró con una operación en curso, o el servidor
 * la cerró porque la plaza fue suspendida o no está activa.
 */
export default function SessionNotice() {
  const show = useVerifyNotice();
  const [closedReason] = useState(peekSessionClosedReason);
  // Se borra al montarse, no al leerse: un render descartado no debe perder el aviso.
  useEffect(() => {
    if (closedReason) clearSessionClosedReason();
  }, [closedReason]);
  return (
    <>
      {closedReason && (
        <p role="alert" className="mt-4 rounded-lv-md bg-lv-error-container p-4 text-body-md text-lv-on-error-container">
          {closedReason}
        </p>
      )}
      {show && (
        <p role="alert" className="mt-4 rounded-lv-md bg-lv-secondary-container p-4 text-body-md text-lv-on-secondary-container">
          Tu sesión se cerró mientras se procesaba una operación. Al volver a entrar, revisa si se completó antes de repetirla.
        </p>
      )}
    </>
  );
}
