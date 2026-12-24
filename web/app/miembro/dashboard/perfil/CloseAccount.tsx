"use client";

import { useId, useRef, useState } from "react";
import { card, dangerButton, outlineButton, primaryButton, sectionTitle } from "../../../components/portal/styles";
import TextField from "../../../components/portal/TextField";
import { ApiError, apiFetch, MEMBER_TOKEN_KEY } from "../../../lib/api";
import { clearMemberSession } from "../memberData";

const UNKNOWN = "No pudimos confirmar si tu cuenta se eliminó. Cierra sesión e intenta entrar: si ya no puedes, se eliminó.";

export default function CloseAccount() {
  const dialog = useRef<HTMLDialogElement>(null);
  // Un intento quedó sin confirmar: si el siguiente encuentra la sesión cerrada, se pide verificar.
  const unconfirmed = useRef(false);
  const titleId = useId();
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [closed, setClosed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function dismiss() {
    if (pending) return;
    if (closed) return clearMemberSession();
    dialog.current?.close();
    setPassword("");
    setError(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    if (!password) return setError("Escribe tu contraseña para confirmar.");
    setError(null);
    setPending(true);
    try {
      await apiFetch("/member/account", MEMBER_TOKEN_KEY, {
        method: "DELETE",
        body: JSON.stringify({ password }),
        signal: AbortSignal.timeout(20000),
        outcomeUnknown: unconfirmed.current,
      });
      setClosed(true);
    } catch (err) {
      const rejected = err instanceof ApiError && err.status < 500;
      if (!rejected) unconfirmed.current = true;
      setError(rejected ? err.message : UNKNOWN);
      dialog.current?.querySelector("input")?.focus();
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="eliminar-cuenta" className={`flex w-full max-w-2xl flex-col items-start gap-4 p-6 ${card}`}>
      <div>
        <h2 id="eliminar-cuenta" className={sectionTitle}>Eliminar mi cuenta</h2>
        <p className="mt-1 text-body-md text-lv-on-surface-variant">Borra tus datos de esta plaza. Pierdes tus puntos y cupones, y no se puede deshacer.</p>
      </div>
      <button type="button" onClick={() => dialog.current?.showModal()} className={dangerButton}>Eliminar mi cuenta</button>

      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onCancel={(event) => { event.preventDefault(); dismiss(); }}
        // El segundo Escape cierra el diálogo aunque se cancele el primero: la baja en curso no se oculta.
        onKeyDown={(event) => { if (event.key === "Escape" && pending) event.preventDefault(); }}
        onClose={() => { if (pending || closed) dialog.current?.showModal(); }}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lv-xl bg-lv-surface-container-lowest p-6 text-left text-lv-on-surface shadow-xl backdrop:bg-lv-primary-dark/60"
      >
        {closed ? (
          <>
            <h2 id={titleId} className="font-display text-headline-md">Tu cuenta se eliminó</h2>
            <p role="status" className="mt-3 text-body-lg">Borramos tus datos de esta plaza. Puedes registrarte otra vez cuando quieras y empezar de cero.</p>
            <button type="button" autoFocus onClick={dismiss} className={`mt-5 w-full ${primaryButton}`}>Salir</button>
          </>
        ) : (
          <form noValidate onSubmit={submit}>
            <h2 id={titleId} className="font-display text-headline-md">¿Eliminar tu cuenta?</h2>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-body-md">
              <li>Borramos tu nombre, tu correo, tu código de socio y tus conversaciones con el Asistente.</li>
              <li>Pierdes tus puntos y tus cupones sin usar.</li>
              <li>Tus compras se conservan sin tu nombre ni tu correo, para los totales de la plaza.</li>
            </ul>
            <TextField label="Escribe tu contraseña para confirmar" type="password" autoComplete="current-password" value={password} onChange={setPassword} readOnly={pending} className="mt-5" />
            {error && <p role="alert" className="mt-3 text-body-md text-lv-error">{error}</p>}
            <div className="mt-5 flex flex-wrap gap-3">
              <button type="button" disabled={pending} onClick={dismiss} className={outlineButton}>Conservar mi cuenta</button>
              <button type="submit" disabled={pending} className={`flex-1 ${dangerButton}`}>{pending ? "Eliminando…" : "Sí, eliminar"}</button>
            </div>
          </form>
        )}
      </dialog>
    </section>
  );
}
