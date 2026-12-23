"use client";

import { QRCodeSVG } from "qrcode.react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import SessionNotice from "../components/SessionNotice";
import { ApiError, apiFetch, setToken, SUPERADMIN_TOKEN_KEY } from "../lib/api";
import { loginErrorMessage } from "../lib/loginError";
import { Field } from "./ui";

const MIN_PASSWORD = 12;

type LoginResponse =
  | { token: string }
  | { setupRequired: true; setupToken: string; totpConfigured: boolean };

/** Llamada con el token de configuración, que solo vive en memoria mientras dura esta pantalla. */
async function setupFetch<T>(path: string, setupToken: string, body?: object) {
  return apiFetch<T>(path, "", {
    method: "POST",
    headers: { Authorization: `Bearer ${setupToken}` },
    body: body ? JSON.stringify(body) : undefined,
  });
}

export default function SuperAdminLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [askCode, setAskCode] = useState(false);
  const [setup, setSetup] = useState<{ token: string; totpConfigured: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const data = await apiFetch<LoginResponse>("/superadmin/auth/login", SUPERADMIN_TOKEN_KEY, {
        method: "POST",
        body: JSON.stringify({ email, password, ...(code ? { code } : {}) }),
      });
      if ("setupRequired" in data) {
        setPassword("");
        setSetup({ token: data.setupToken, totpConfigured: data.totpConfigured });
        return;
      }
      setToken(SUPERADMIN_TOKEN_KEY, data.token);
      router.push("/superadmin/plazas");
    } catch (err) {
      if (err instanceof ApiError && (err.code === "TOTP_REQUIRED" || err.code === "TOTP_INVALID")) {
        setAskCode(true);
        setCode("");
        setError(err.message);
      } else {
        setError(loginErrorMessage(err));
      }
    } finally {
      setLoading(false);
    }
  }

  if (setup) {
    return (
      <Setup
        setupToken={setup.token}
        totpConfigured={setup.totpConfigured}
        onDone={(token) => {
          setToken(SUPERADMIN_TOKEN_KEY, token);
          router.push("/superadmin/plazas");
        }}
      />
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-mp-navy-dark px-6">
      <form onSubmit={handleSubmit} className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-xl">
        <p className="text-xs font-bold tracking-wide text-mp-navy/70">LOYVANTA · PLATAFORMA</p>
        <h1 className="mt-1 text-xl font-bold text-mp-navy">Administración de la plataforma</h1>
        <p className="mt-1 text-sm text-mp-navy/70">Solo para el equipo que da de alta y administra las plazas.</p>

        <SessionNotice />

        <div className="mt-6 space-y-4">
          <Field id="sa-email" label="Correo" type="email" value={email} onChange={setEmail} autoComplete="username" />
          <Field id="sa-password" label="Contraseña" type="password" value={password} onChange={setPassword} autoComplete="current-password" />
          {askCode && (
            <Field
              id="sa-code"
              label="Código de tu app de autenticación"
              value={code}
              onChange={setCode}
              autoComplete="one-time-code"
              inputMode="numeric"
            />
          )}

          {error && <p role="alert" className="text-xs font-semibold text-red-600">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-mp-navy py-3 text-sm font-bold text-white transition hover:bg-mp-navy-light disabled:opacity-60"
          >
            {loading ? "Ingresando..." : "Ingresar"}
          </button>
        </div>
      </form>
    </div>
  );
}

function Setup({ setupToken, totpConfigured, onDone }: {
  setupToken: string;
  totpConfigured: boolean;
  onDone: (token: string) => void;
}) {
  const [secret, setSecret] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const needsQr = !totpConfigured;

  async function generate() {
    setError(null);
    setBusy(true);
    try {
      setSecret(await setupFetch<{ secret: string; otpauthUri: string }>("/superadmin/auth/setup/totp", setupToken));
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos generar el código QR.");
    } finally {
      setBusy(false);
    }
  }

  async function complete(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (newPassword.length < MIN_PASSWORD) return setError(`La contraseña nueva debe tener al menos ${MIN_PASSWORD} caracteres.`);
    if (newPassword !== confirm) return setError("Las contraseñas nuevas no coinciden.");
    setBusy(true);
    try {
      const data = await setupFetch<{ token: string }>("/superadmin/auth/setup/complete", setupToken, { code, newPassword });
      onDone(data.token);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401
        ? "Pasaron más de 10 minutos. Vuelve a iniciar sesión para continuar."
        : err instanceof Error ? err.message : "No pudimos completar la configuración.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-mp-navy-dark px-6 py-10">
      <form onSubmit={complete} className="w-full max-w-md rounded-2xl bg-white p-8 shadow-xl">
        <p className="text-xs font-bold tracking-wide text-mp-navy/70">LOYVANTA · PLATAFORMA</p>
        <h1 className="mt-1 text-xl font-bold text-mp-navy">Configura tu acceso</h1>
        <p className="mt-1 text-sm text-mp-navy/70">
          Es tu primer acceso: activa la verificación en dos pasos y cambia tu contraseña temporal.
        </p>

        {needsQr && (
          <div className="mt-6 rounded-xl bg-mp-surface p-4">
            <p className="text-sm font-semibold text-mp-navy">1. Escanea el código con tu app de autenticación</p>
            {!secret ? (
              <button
                type="button"
                onClick={generate}
                disabled={busy}
                className="mt-3 rounded-lg bg-mp-navy px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
              >
                Generar código QR
              </button>
            ) : (
              <div className="mt-3 space-y-3">
                <p role="alert" className="rounded-lg bg-mp-gold/15 px-3 py-2 text-xs font-semibold text-mp-gold-dark">
                  Este código solo se muestra ahora. No tomes captura de pantalla ni lo compartas.
                </p>
                <div className="flex justify-center rounded-lg bg-white p-3">
                  <QRCodeSVG value={secret.otpauthUri} size={180} aria-label="Código QR para tu app de autenticación" />
                </div>
                <p className="text-xs text-mp-navy/70">
                  Si no puedes escanearlo, escribe esta clave en tu app:{" "}
                  <span data-testid="totp-secret" className="break-all font-mono font-semibold text-mp-navy">{secret.secret}</span>
                </p>
              </div>
            )}
          </div>
        )}

        <div className="mt-6 space-y-4">
          <p className="text-sm font-semibold text-mp-navy">{needsQr ? "2. Confirma y elige tu contraseña" : "Confirma y elige tu contraseña"}</p>
          <Field id="setup-code" label="Código de 6 dígitos" value={code} onChange={setCode} autoComplete="one-time-code" inputMode="numeric" />
          <Field id="setup-password" label="Contraseña nueva (mínimo 12 caracteres)" type="password" value={newPassword} onChange={setNewPassword} autoComplete="new-password" />
          <Field id="setup-confirm" label="Confirma la contraseña nueva" type="password" value={confirm} onChange={setConfirm} autoComplete="new-password" />

          {error && <p role="alert" className="text-xs font-semibold text-red-600">{error}</p>}

          <button
            type="submit"
            disabled={busy || (needsQr && !secret)}
            className="w-full rounded-lg bg-mp-navy py-3 text-sm font-bold text-white transition hover:bg-mp-navy-light disabled:opacity-60"
          >
            {busy ? "Guardando..." : "Activar y entrar"}
          </button>
        </div>
      </form>
    </div>
  );
}
