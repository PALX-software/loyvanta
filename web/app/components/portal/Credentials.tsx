"use client";

import { useEffect } from "react";
import { insetCard } from "./styles";

/** Acceso recién creado o renovado de un locatario. La contraseña temporal no se vuelve a mostrar. */
export default function Credentials({ email, password }: { email: string; password: string }) {
  // Recargar o cerrar la página la perdería.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  return (
    <>
      <p role="status" className="text-body-lg text-lv-on-surface">
        Entrega estas credenciales al locatario por un medio seguro. La contraseña temporal solo se muestra ahora;
        al entrar al Portal del locatario se le pedirá cambiarla por una de al menos 8 caracteres.
      </p>
      <dl className={`flex flex-col gap-3 p-4 ${insetCard}`}>
        <div>
          <dt className="text-body-md text-lv-on-surface-variant">Correo</dt>
          <dd className="text-title-md text-lv-on-surface wrap-anywhere">{email}</dd>
        </div>
        <div>
          <dt className="text-body-md text-lv-on-surface-variant">Contraseña temporal</dt>
          <dd data-testid="retailer-temporary-password" className="select-all font-mono text-title-md text-lv-primary wrap-anywhere">{password}</dd>
        </div>
      </dl>
    </>
  );
}
