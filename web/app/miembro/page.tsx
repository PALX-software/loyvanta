"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import AuthFrame from "../components/portal/AuthFrame";
import PlazaSelect from "../components/portal/PlazaSelect";
import { card, field, fieldLabel, primaryButton, textLink } from "../components/portal/styles";
import SessionNotice from "../components/SessionNotice";
import { loginErrorMessage } from "../lib/loginError";
import { apiFetch, MEMBER_TOKEN_KEY, setToken } from "../lib/api";
import { useMemberNotice } from "../lib/memberNotice";
import { rememberPlaza, withPlaza } from "../lib/plaza";

export default function MemberLoginPage() {
  const router = useRouter();
  const signUpOpen = useMemberNotice().state === "open";
  const [plazaSlug, setPlazaSlug] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!plazaSlug) {
      setError("Elige tu plaza para continuar.");
      return;
    }
    setLoading(true);
    try {
      const data = await apiFetch<{ token: string }>("/auth/login", MEMBER_TOKEN_KEY, {
        method: "POST",
        body: JSON.stringify({ plazaSlug, email, password }),
      });
      rememberPlaza(plazaSlug);
      setToken(MEMBER_TOKEN_KEY, data.token);
      router.push("/miembro/dashboard");
    } catch (err) {
      setError(loginErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthFrame headline="Suma puntos en los locales participantes" profile="socio">
      <form onSubmit={handleSubmit} className={`p-6 sm:p-8 ${card}`}>
        <h1 className="font-display text-headline-md text-lv-on-surface">Mi membresía</h1>
        <p className="mt-1 text-body-md text-lv-on-surface-variant">Accede a tus puntos, beneficios y recompensas.</p>

        <SessionNotice />

        <div className="mt-6 space-y-4">
          <PlazaSelect value={plazaSlug} onChange={setPlazaSlug} hint="Tu cuenta y tus puntos son de la plaza donde te registraste." />
          <div>
            <label htmlFor="login-email" className={fieldLabel}>Correo</label>
            <input
              id="login-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={field}
            />
          </div>
          <div>
            <label htmlFor="login-password" className={fieldLabel}>Contraseña</label>
            <input
              id="login-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={field}
            />
          </div>

          {error && <p role="alert" className="text-body-md text-lv-error">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className={`w-full ${primaryButton}`}
          >
            {loading ? "Ingresando..." : "Ingresar"}
          </button>
          {signUpOpen && (
            <p className="text-center text-body-md text-lv-on-surface-variant">
              ¿Aún no eres socio?{" "}
              <Link href={withPlaza("/miembro/registro", plazaSlug)} className={textLink}>Crea tu cuenta gratis</Link>
            </p>
          )}
        </div>
      </form>
    </AuthFrame>
  );
}
