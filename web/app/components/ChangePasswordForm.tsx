"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch } from "../lib/api";
import { clearSession, tokenKey, useRoleSession } from "../lib/session";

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
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (newPassword.length < MIN_LENGTH) return setError(`La contraseña nueva debe tener al menos ${MIN_LENGTH} caracteres.`);
    if (newPassword !== confirm) return setError("Las contraseñas nuevas no coinciden.");
    setSaving(true);
    try {
      await apiFetch(`/${role}/auth/password`, tokenKey(role), {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      router.replace(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos cambiar tu contraseña.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-mp-navy px-6">
      <form onSubmit={handleSubmit} className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-xl">
        <p className="text-xs font-bold tracking-wide text-mp-navy/50">LOYVANTA</p>
        <h1 className="mt-1 text-xl font-bold text-mp-navy">Crea tu contraseña</h1>
        <p className="mt-1 text-sm text-mp-navy/60">
          Entraste con una contraseña temporal. Elige una nueva que solo tú conozcas para continuar.
        </p>

        <div className="mt-6 space-y-4">
          <PasswordField id="current-password" label="Contraseña temporal" value={currentPassword} onChange={setCurrentPassword} autoComplete="current-password" />
          <PasswordField id="new-password" label="Contraseña nueva" value={newPassword} onChange={setNewPassword} autoComplete="new-password" />
          <PasswordField id="confirm-password" label="Confirma la contraseña nueva" value={confirm} onChange={setConfirm} autoComplete="new-password" />

          {error && <p role="alert" className="text-xs font-semibold text-red-600">{error}</p>}

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-lg bg-mp-navy py-3 text-sm font-bold text-white transition hover:bg-mp-navy-light disabled:opacity-60"
          >
            {saving ? "Guardando..." : "Guardar contraseña"}
          </button>
          <button type="button" onClick={() => clearSession(role)} className="w-full text-xs font-semibold text-mp-navy/60 hover:text-mp-navy">
            Cerrar sesión
          </button>
        </div>
      </form>
    </div>
  );
}

function PasswordField({ id, label, value, onChange, autoComplete }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="text-xs font-semibold text-mp-navy/70">{label}</label>
      <input
        id={id}
        type="password"
        value={value}
        autoComplete={autoComplete}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-black/10 px-3.5 py-2.5 text-sm outline-none focus:border-mp-navy"
      />
    </div>
  );
}
