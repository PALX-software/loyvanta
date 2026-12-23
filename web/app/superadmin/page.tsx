"use client";

import { QRCodeSVG } from "qrcode.react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import SessionNotice from "../components/SessionNotice";
import { ApiError, apiFetch, setToken, SUPERADMIN_TOKEN_KEY } from "../lib/api";
import { loginErrorMessage } from "../lib/loginError";
import { Field, FormError } from "./ui";

const MIN_PASSWORD = 12;
const EXPIRED = "Pasaron más de 10 minutos. Vuelve a iniciar sesión para continuar.";

type LoginResponse =
  | { token: string }
  | { setupRequired: true; setupToken: string; totpConfigured: boolean; passwordChangeRequired?: boolean };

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
  const [setup, setSetup] = useState<{ token: string; totpConfigured: boolean; passwordChangeRequired: boolean } | null>(null);
  const [error, setError] = useState<{ message: string; field: "code" | "credentials" | null } | null>(null);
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
        setCode("");
        setAskCode(false);
        // Una API anterior no enviaba passwordChangeRequired: entonces se pide siempre.
        setSetup({ token: data.setupToken, totpConfigured: data.totpConfigured, passwordChangeRequired: data.passwordChangeRequired ?? true });
        return;
      }
      setToken(SUPERADMIN_TOKEN_KEY, data.token);
      router.push("/superadmin/plazas");
    } catch (err) {
      if (err instanceof ApiError && err.code === "TOTP_REQUIRED") {
        // Contraseña correcta: falta el código. No es un error de la persona.
        setAskCode(true);
        setCode("");
        setError(null);
      } else if (err instanceof ApiError && err.code === "TOTP_INVALID") {
        setAskCode(true);
        setCode("");
        setError({ message: err.message, field: "code" });
      } else {
        setError({ message: loginErrorMessage(err), field: err instanceof ApiError && err.status === 401 ? "credentials" : null });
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
        passwordChangeRequired={setup.passwordChangeRequired}
        onDone={(token) => {
          setToken(SUPERADMIN_TOKEN_KEY, token);
          router.push("/superadmin/plazas");
        }}
        onCancel={() => {
          setSetup(null);
          setError(null);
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
        <p className="mt-2 text-xs text-mp-navy/70">Por seguridad, tu sesión de plataforma solo vale en esta pestaña.</p>

        <SessionNotice />

        <div className="mt-6 space-y-4">
          <Field id="sa-email" label="Correo" type="email" value={email} onChange={setEmail} autoComplete="username" errorId={error?.field === "credentials" ? LOGIN_ERROR_ID : undefined} />
          <Field id="sa-password" label="Contraseña" type="password" value={password} onChange={setPassword} autoComplete="current-password" errorId={error?.field === "credentials" ? LOGIN_ERROR_ID : undefined} />
          {askCode && (
            <Field
              id="sa-code"
              label="Código de 6 dígitos de tu app de autenticación"
              value={code}
              onChange={(v) => setCode(onlyDigits(v))}
              autoComplete="one-time-code"
              inputMode="numeric"
              autoFocus
              errorId={error?.field === "code" ? LOGIN_ERROR_ID : undefined}
            />
          )}

          <FormError id={LOGIN_ERROR_ID} message={error?.message ?? null} />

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

const LOGIN_ERROR_ID = "sa-login-error";

/** Código TOTP: solo los 6 primeros dígitos (acepta pegar «123 456» o con guiones). */
function onlyDigits(value: string) {
  return value.replace(/\D/g, "").slice(0, 6);
}
const SETUP_ERROR_ID = "sa-setup-error";

/** Texto de la configuración según lo que falte en la cuenta. */
function setupIntro(needsQr: boolean, needsPassword: boolean) {
  if (needsQr && needsPassword) return "Es tu primer acceso: activa la verificación en dos pasos y cambia tu contraseña temporal.";
  if (needsQr) return "Tu verificación en dos pasos no está activa. Configúrala de nuevo con tu app de autenticación para continuar.";
  return "Tu contraseña es temporal. Confirma con el código de tu app de autenticación y elige una nueva para continuar.";
}

function Setup({ setupToken, totpConfigured, passwordChangeRequired, onDone, onCancel }: {
  setupToken: string;
  totpConfigured: boolean;
  passwordChangeRequired: boolean;
  onDone: (token: string) => void;
  onCancel: () => void;
}) {
  const [secret, setSecret] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<{ message: string; field: "code" | "password" | "confirm" | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const needsQr = !totpConfigured;
  const needsPassword = passwordChangeRequired;

  async function generate() {
    setError(null);
    setBusy(true);
    try {
      setSecret(await setupFetch<{ secret: string; otpauthUri: string }>("/superadmin/auth/setup/totp", setupToken));
    } catch (err) {
      setError({ message: err instanceof ApiError && err.status === 401 ? EXPIRED : err instanceof Error ? err.message : "No pudimos generar el código QR.", field: null });
    } finally {
      setBusy(false);
    }
  }

  async function complete(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (needsPassword) {
      if (newPassword.length < MIN_PASSWORD) return setError({ message: `La contraseña nueva debe tener al menos ${MIN_PASSWORD} caracteres.`, field: "password" });
      if (newPassword !== confirm) return setError({ message: "Las contraseñas nuevas no coinciden.", field: "confirm" });
    }
    setBusy(true);
    try {
      const data = await setupFetch<{ token: string }>("/superadmin/auth/setup/complete", setupToken, needsPassword ? { code, newPassword } : { code });
      onDone(data.token);
    } catch (err) {
      const apiCode = err instanceof ApiError ? err.code : undefined;
      setError({
        message: err instanceof ApiError && err.status === 401 ? EXPIRED : err instanceof Error ? err.message : "No pudimos completar la configuración.",
        field: apiCode === "TOTP_INVALID" ? "code" : apiCode === "PASSWORD_UNCHANGED" || apiCode === "PASSWORD_REQUIRED" ? "password" : null,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-mp-navy-dark px-6 py-10">
      <form onSubmit={complete} className="w-full max-w-md rounded-2xl bg-white p-8 shadow-xl">
        <p className="text-xs font-bold tracking-wide text-mp-navy/70">LOYVANTA · PLATAFORMA</p>
        <h1 className="mt-1 text-xl font-bold text-mp-navy">Configura tu acceso</h1>
        <p className="mt-1 text-sm text-mp-navy/70">{setupIntro(needsQr, needsPassword)}</p>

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
          <p className="text-sm font-semibold text-mp-navy">
            {needsQr ? "2. " : ""}{needsPassword ? "Confirma y elige tu contraseña" : "Confirma con un código"}
          </p>
          <Field
            id="setup-code"
            label="Código de 6 dígitos"
            value={code}
            onChange={(v) => setCode(onlyDigits(v))}
            autoComplete="one-time-code"
            inputMode="numeric"
            autoFocus={!needsQr}
            errorId={error?.field === "code" ? SETUP_ERROR_ID : undefined}
          />
          {needsPassword && (
            <>
              <Field id="setup-password" label={`Contraseña nueva (mínimo ${MIN_PASSWORD} caracteres)`} type="password" value={newPassword} onChange={setNewPassword} autoComplete="new-password" errorId={error?.field === "password" ? SETUP_ERROR_ID : undefined} />
              <Field id="setup-confirm" label="Confirma la contraseña nueva" type="password" value={confirm} onChange={setConfirm} autoComplete="new-password" errorId={error?.field === "confirm" ? SETUP_ERROR_ID : undefined} />
            </>
          )}

          <FormError id={SETUP_ERROR_ID} message={error?.message ?? null} />

          <button
            type="submit"
            disabled={busy || (needsQr && !secret)}
            className="w-full rounded-lg bg-mp-navy py-3 text-sm font-bold text-white transition hover:bg-mp-navy-light disabled:opacity-60"
          >
            {busy ? "Guardando..." : "Activar y entrar"}
          </button>
          <button type="button" onClick={onCancel} className="w-full text-xs font-semibold text-mp-navy/70 hover:text-mp-navy">
            Volver al inicio de sesión
          </button>
        </div>
      </form>
    </div>
  );
}
