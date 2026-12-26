"use client";

import { useState } from "react";
import { flushSync } from "react-dom";
import Credentials from "../../../components/portal/Credentials";
import { insetCard, outlineButton, primaryButton, textLink } from "../../../components/portal/styles";
import TextField from "../../../components/portal/TextField";
import { ADMIN_TOKEN_KEY, apiFetch, errorText } from "../../../lib/api";

interface Props {
  store: { id: string; name: string; retailer: { name: string; email: string } | null };
  onChanged: () => void;
}

/** Cuenta propia con la que el locatario entra al portal de su local. */
export default function StoreAccess({ store, onChanged }: Props) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", email: "" });
  const [issued, setIssued] = useState<{ email: string; password: string } | null>(null);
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
      setIssued({ email: retailer.email, password: temporaryPassword });
    } catch (err) {
      setError(errorText(err));
    }
    setSaving(false);
  }

  if (issued) {
    return (
      <section aria-label={`Acceso de ${store.name}`} className={`flex flex-col gap-4 p-4 ${insetCard}`}>
        <Credentials email={issued.email} password={issued.password} />
        <button type="button" onClick={() => { setIssued(null); onChanged(); }} className={`self-start ${primaryButton}`}>Ya las entregué</button>
      </section>
    );
  }

  return (
    <div className="flex flex-col gap-2 border-t border-lv-outline-variant pt-3">
      {store.retailer ? (
        <p className="text-body-md text-lv-on-surface-variant wrap-anywhere">Entra al portal con {store.retailer.email}</p>
      ) : (
        <p className="text-body-md text-lv-on-surface-variant">Su locatario aún no tiene acceso al portal.</p>
      )}
      {!open ? (
        <button id={buttonId} type="button" onClick={() => toggle(true)} aria-label={`${store.retailer ? "Renovar" : "Dar"} acceso de ${store.name}`} className={`self-start ${textLink}`}>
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
