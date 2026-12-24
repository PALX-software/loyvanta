"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { StorefrontIcon } from "../components/portal/icons";
import { card, field, fieldLabel, primaryButton, textLink } from "../components/portal/styles";
import SessionNotice from "../components/SessionNotice";
import { loginErrorMessage } from "../lib/loginError";
import { apiFetch, MEMBER_TOKEN_KEY, setToken } from "../lib/api";
import { preferredPlaza, rememberPlaza, usePublicPlazas } from "../lib/plaza";

export default function MemberLoginPage() {
  const router = useRouter();
  const plazas = usePublicPlazas();
  const [plazaSlug, setPlazaSlug] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  // Preselecciona la plaza de `?plaza=` o la última usada, si sigue disponible; con una sola plaza, esa.
  useEffect(() => {
    const list = plazas.plazas;
    if (!list) return;
    const preferred = preferredPlaza();
    // La plaza de `?plaza=` o la recordada ya no está en la lista (suspendida o dada de baja):
    // se avisa y no se preselecciona otra, aunque solo haya una; la persona elige.
    const gone = !!preferred && !list.some((p) => p.slug === preferred);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- la lista llega de la API
    setUnavailable(gone);
    const match = gone ? undefined : list.find((p) => p.slug === preferred) ?? (list.length === 1 ? list[0] : undefined);
    if (match) setPlazaSlug((current) => current || match.slug);
  }, [plazas.plazas]);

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
    <div className="flex min-h-screen flex-col bg-lv-background">
      <header className="bg-lv-primary px-8 pb-24 pt-8 text-lv-on-primary sm:pt-12">
        <div className="mx-auto w-full max-w-sm">
          <p className="flex items-center gap-2 font-display text-title-lg">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-lv-md bg-lv-primary-container text-lv-on-primary-container">
              <StorefrontIcon className="h-5 w-5" />
            </span>
            Loyvanta
          </p>
          <p className="mt-6 font-display text-headline-lg-mobile sm:text-headline-lg">Suma puntos en los locales participantes</p>
        </div>
      </header>
      <main className="mx-auto -mt-16 w-full max-w-md px-4 pb-12">
        <form onSubmit={handleSubmit} className={`p-6 sm:p-8 ${card}`}>
          <h1 className="font-display text-headline-md text-lv-on-surface">Mi membresía</h1>
          <p className="mt-1 text-body-md text-lv-on-surface-variant">Accede a tus puntos, beneficios y recompensas.</p>

          <SessionNotice />

          <div className="mt-6 space-y-4">
            <div>
              <label htmlFor="login-plaza" className={fieldLabel}>Plaza</label>
              <select
                id="login-plaza"
                value={plazaSlug}
                onChange={(e) => {
                  setPlazaSlug(e.target.value);
                  if (e.target.value) setUnavailable(false);
                }}
                disabled={!plazas.plazas || plazas.plazas.length === 0}
                aria-describedby={unavailable ? "login-plaza-unavailable" : undefined}
                className={field}
              >
                <option value="">{plazas.plazas ? "Elige tu plaza" : "Cargando plazas…"}</option>
                {plazas.plazas?.map((p) => (
                  <option key={p.slug} value={p.slug}>
                    {p.city ? `${p.name} · ${p.city}` : p.name}
                  </option>
                ))}
              </select>
              {unavailable && (
                <p id="login-plaza-unavailable" role="status" className="mt-1 text-body-md text-lv-error">
                  La plaza que elegiste ya no está disponible. Elige otra o comunícate con la administración de tu plaza.
                </p>
              )}
              {plazas.plazas?.length === 0 && (
                <p role="status" className="mt-1 text-body-md text-lv-on-surface-variant">Todavía no hay plazas disponibles.</p>
              )}
              {plazas.failed && (
                <p role="alert" className="mt-1 text-body-md text-lv-error">
                  No pudimos cargar las plazas.{" "}
                  <button type="button" onClick={plazas.reload} className={`${textLink} underline`}>Reintentar</button>
                </p>
              )}
              <p className="mt-1 text-body-md text-lv-on-surface-variant">Tu cuenta y tus puntos son de la plaza donde te registraste.</p>
            </div>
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
          </div>
        </form>
      </main>
    </div>
  );
}
