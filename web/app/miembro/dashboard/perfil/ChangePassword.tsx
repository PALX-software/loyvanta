"use client";

import { useRef, useState } from "react";
import { card, outlineButton, primaryButton, sectionTitle } from "../../../components/portal/styles";
import TextField from "../../../components/portal/TextField";
import { ApiError, apiFetch, MEMBER_TOKEN_KEY } from "../../../lib/api";
import { getToken, replaceToken } from "../../../lib/session";

const MIN_LENGTH = 8;
const UNKNOWN = "No pudimos confirmar si tu contraseña cambió. Cierra sesión e intenta entrar con la nueva.";

/** Cambio de contraseña del socio: cierra sus sesiones en otros dispositivos. */
export default function ChangePassword() {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Un intento quedó sin confirmar: si el siguiente encuentra la sesión cerrada, se pide verificar.
  const unconfirmed = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  function toggle(show: boolean) {
    setOpen(show);
    setCurrent("");
    setNext("");
    setConfirm("");
    setError(null);
    // El botón que se pulsó desaparece: el foco pasa al encabezado.
    heading.current?.focus();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    if (!current) return setError("Escribe tu contraseña actual.");
    if (next.length < MIN_LENGTH) return setError(`La contraseña nueva debe tener al menos ${MIN_LENGTH} caracteres.`);
    if (next !== confirm) return setError("Las contraseñas nuevas no coinciden.");
    setError(null);
    setPending(true);
    const session = getToken(MEMBER_TOKEN_KEY);
    try {
      const { token } = await apiFetch<{ token: string }>("/auth/password", MEMBER_TOKEN_KEY, {
        method: "POST",
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
        signal: AbortSignal.timeout(20000),
        outcomeUnknown: unconfirmed.current,
      });
      // Se cerró la sesión mientras tanto: no se abre otra vez.
      if (!replaceToken(MEMBER_TOKEN_KEY, token, session)) return;
      unconfirmed.current = false;
      setSaved(true);
      toggle(false);
    } catch (err) {
      const rejected = err instanceof ApiError && err.status < 500;
      if (!rejected) unconfirmed.current = true;
      setError(rejected ? err.message : UNKNOWN);
      form.current?.querySelector("input")?.focus();
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="contrasena" className={`flex w-full max-w-2xl flex-col items-start gap-4 p-6 ${card}`}>
      <div>
        <h2 ref={heading} id="contrasena" tabIndex={-1} className={`outline-none ${sectionTitle}`}>Contraseña</h2>
        <p className="mt-1 text-body-md text-lv-on-surface-variant">Al cambiarla se cierra tu sesión en los demás dispositivos.</p>
      </div>
      <p role="status" className={saved && !open ? "text-body-md text-lv-primary" : "sr-only"}>{saved && !open ? "Cambiaste tu contraseña." : ""}</p>
      {open ? (
        <form ref={form} noValidate onSubmit={submit} className="flex w-full max-w-md flex-col gap-4">
          <TextField label="Contraseña actual" type="password" autoComplete="current-password" value={current} onChange={setCurrent} readOnly={pending} />
          <TextField label={`Contraseña nueva (mínimo ${MIN_LENGTH} caracteres)`} type="password" autoComplete="new-password" value={next} onChange={setNext} readOnly={pending} />
          <TextField label="Confirma la contraseña nueva" type="password" autoComplete="new-password" value={confirm} onChange={setConfirm} readOnly={pending} />
          {error && <p role="alert" className="text-body-md text-lv-error">{error}</p>}
          <div className="flex flex-wrap gap-3">
            <button type="submit" disabled={pending} className={primaryButton}>{pending ? "Guardando…" : "Guardar contraseña"}</button>
            <button type="button" disabled={pending} onClick={() => toggle(false)} className={outlineButton}>Volver</button>
          </div>
        </form>
      ) : (
        <button type="button" onClick={() => { setSaved(false); toggle(true); }} className={outlineButton}>Cambiar contraseña</button>
      )}
    </section>
  );
}
