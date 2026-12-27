"use client";

import { useState } from "react";
import { flushSync } from "react-dom";
import { outlineButton, primaryButton, textLink } from "../../../components/portal/styles";
import TextField from "../../../components/portal/TextField";
import { ADMIN_TOKEN_KEY, ApiError, apiFetch, errorText } from "../../../lib/api";

interface Props {
  store: { id: string; name: string; retailer: { name: string; email: string } | null };
  onChanged: () => void;
  /** La contraseña se muestra en la página, no aquí: un filtro puede quitar esta tarjeta. */
  onIssued: (issued: IssuedAccess) => void;
  /** También en la página: al recargar la lista, esta tarjeta puede desaparecer. */
  onUnconfirmed: (message: string) => void;
}

export interface IssuedAccess { storeId: string; store: string; email: string; password: string }

/** Cuenta propia con la que el locatario entra al portal de su local. */
export default function StoreAccess({ store, onChanged, onIssued, onUnconfirmed }: Props) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", email: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const buttonId = `acceso-${store.id}`;

  function toggle(show: boolean) {
    setError(null);
    flushSync(() => setOpen(show));
    if (!show) document.getElementById(buttonId)?.focus();
  }

  async function request(path: string, body?: object) {
    setError(null);
    setSaving(true);
    try {
      const { retailer, temporaryPassword } = await apiFetch<{ retailer: { email: string }; temporaryPassword: string }>(
        `/admin/stores/${store.id}/${path}`, ADMIN_TOKEN_KEY, { method: "POST", ...(body && { body: JSON.stringify(body) }) }
      );
      setOpen(false);
      onIssued({ storeId: store.id, store: store.name, email: retailer.email, password: temporaryPassword });
      onChanged();
    } catch (err) {
      if (!(err instanceof ApiError)) {
        // Pudo haberse creado: la lista muestra lo que quedó.
        setOpen(false);
        onUnconfirmed(`No pudimos confirmar el acceso de ${store.name}. Usa «Renovar acceso» para obtener una contraseña; si solo aparece «Dar acceso», inténtalo de nuevo.`);
        onChanged();
      } else {
        setError(errorText(err));
        if (err.status === 409) onChanged();
      }
    }
    setSaving(false);
  }

  return (
    <div className="flex flex-col gap-2 border-t border-lv-outline-variant pt-3">
      {store.retailer ? (
        <p className="text-body-md text-lv-on-surface-variant wrap-anywhere">Entra al portal con {store.retailer.email}</p>
      ) : (
        <p className="text-body-md text-lv-on-surface-variant">Su locatario aún no tiene acceso al portal.</p>
      )}
      {!open ? (
        <button id={buttonId} type="button" onClick={() => toggle(true)} aria-label={store.retailer ? `Renovar acceso de ${store.name}` : `Dar acceso a ${store.name}`} className={`self-start ${textLink}`}>
          {store.retailer ? "Renovar acceso" : "Dar acceso"}
        </button>
      ) : store.retailer ? (
        <div role="group" aria-label={`Renovar acceso de ${store.name}`} className="flex flex-col gap-3">
          <p className="text-body-md text-lv-on-surface">Se creará una contraseña temporal nueva. La actual dejará de servir y se cerrarán sus sesiones.</p>
          <div className="flex flex-wrap gap-3">
            <button type="button" autoFocus disabled={saving} onClick={() => request("temporary-password")} className={primaryButton}>{saving ? "Creando…" : "Crear contraseña"}</button>
            <button type="button" disabled={saving} onClick={() => toggle(false)} className={outlineButton}>Cancelar</button>
          </div>
        </div>
      ) : (
        <form aria-label={`Dar acceso a ${store.name}`} onSubmit={(e) => { e.preventDefault(); request("access", form); }} className="flex flex-col gap-3">
          <TextField label="Nombre del locatario" value={form.name} onChange={(name) => setForm((f) => ({ ...f, name }))} minLength={2} maxLength={120} required autoFocus />
          <TextField label="Correo con el que entrará" type="email" value={form.email} onChange={(email) => setForm((f) => ({ ...f, email }))} maxLength={200} required />
          <div className="flex flex-wrap gap-3">
            <button type="submit" disabled={saving} className={primaryButton}>{saving ? "Creando…" : "Crear acceso"}</button>
            <button type="button" disabled={saving} onClick={() => toggle(false)} className={outlineButton}>Cancelar</button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="text-body-md text-lv-error">{error}</p>}
    </div>
  );
}
