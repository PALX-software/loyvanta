"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import AuthFrame from "./portal/AuthFrame";
import { card, field, fieldLabel, primaryButton, textLink } from "./portal/styles";
import { ApiError, apiFetch } from "../lib/api";
import { clearSession, getToken, replaceToken, tokenKey, useRoleSession } from "../lib/session";

const MIN_LENGTH = 8;

/**
 * Cambio de la contraseña temporal que dio la administración de la plataforma. Hasta que se
 * cambia, la API solo acepta esta operación con esa sesión.
 */
export default function ChangePasswordForm({ role, next }: { role: "admin" | "retailer"; next: string }) {
  const active = useRoleSession(role);
  if (!active) return null;
  return <Form role={role} next={next} />;
}

function Form({ role, next }: { role: "admin" | "retailer"; next: string }) {
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<{ message: string; field: "current" | "new" | "confirm" | null } | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (newPassword.length < MIN_LENGTH) return setError({ message: `La contraseña nueva debe tener al menos ${MIN_LENGTH} caracteres.`, field: "new" });
    if (newPassword !== confirm) return setError({ message: "Las contraseñas nuevas no coinciden.", field: "confirm" });
    setSaving(true);
    const session = getToken(tokenKey(role));
    try {
      // El cambio revoca los tokens anteriores (también el de esta sesión): la API devuelve uno nuevo.
      const data = await apiFetch<{ ok: true; token: string }>(`/${role}/auth/password`, tokenKey(role), {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (replaceToken(tokenKey(role), data.token, session)) router.replace(next);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined;
      setError({
        message: err instanceof Error ? err.message : "No pudimos cambiar tu contraseña.",
        field: code === "WRONG_PASSWORD" ? "current" : code === "PASSWORD_UNCHANGED" ? "new" : null,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <AuthFrame headline="Protege tu cuenta">
      <form onSubmit={handleSubmit} className={`p-6 sm:p-8 ${card}`}>
        <h1 className="font-display text-headline-md text-lv-on-surface">Crea tu contraseña</h1>
        <p className="mt-1 text-body-md text-lv-on-surface-variant">
          Entraste con una contraseña temporal. Elige una nueva que solo tú conozcas para continuar.
        </p>

        <div className="mt-6 space-y-4">
          <PasswordField id="current-password" label="Contraseña temporal" value={currentPassword} onChange={setCurrentPassword} autoComplete="current-password" invalid={error?.field === "current"} />
          <PasswordField id="new-password" label={`Contraseña nueva (mínimo ${MIN_LENGTH} caracteres)`} value={newPassword} onChange={setNewPassword} autoComplete="new-password" invalid={error?.field === "new"} />
          <PasswordField id="confirm-password" label="Confirma la contraseña nueva" value={confirm} onChange={setConfirm} autoComplete="new-password" invalid={error?.field === "confirm"} />

          {error && <p id={ERROR_ID} role="alert" className="text-body-md text-lv-error">{error.message}</p>}

          <button
            type="submit"
            disabled={saving}
            className={`w-full ${primaryButton}`}
          >
            {saving ? "Guardando..." : "Guardar contraseña"}
          </button>
          <button type="button" onClick={() => clearSession(role)} className={`w-full justify-center ${textLink}`}>
            Cerrar sesión
          </button>
        </div>
      </form>
    </AuthFrame>
  );
}

const ERROR_ID = "change-password-error";

function PasswordField({ id, label, value, onChange, autoComplete, invalid }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  invalid: boolean;
}) {
  return (
    <div>
      <label htmlFor={id} className={fieldLabel}>{label}</label>
      <input
        id={id}
        type="password"
        value={value}
        autoComplete={autoComplete}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? ERROR_ID : undefined}
        onChange={(e) => onChange(e.target.value)}
        className={field}
      />
    </div>
  );
}
