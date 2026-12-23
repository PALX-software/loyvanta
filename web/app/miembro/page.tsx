"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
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
    <div className="flex min-h-screen items-center justify-center bg-mp-navy px-6">
      <form onSubmit={handleSubmit} className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-xl">
        <p className="text-xs font-bold tracking-wide text-mp-navy/50">LOYVANTA</p>
        <h1 className="mt-1 text-xl font-bold text-mp-navy">Mi membresía</h1>
        <p className="mt-1 text-sm text-mp-navy/50">Accede a tus puntos, beneficios y recompensas.</p>

        <SessionNotice />

        <div className="mt-6 space-y-4">
          <div>
            <label htmlFor="login-plaza" className="text-xs font-semibold text-mp-navy/70">Plaza</label>
            <select
              id="login-plaza"
              value={plazaSlug}
              onChange={(e) => {
                setPlazaSlug(e.target.value);
                if (e.target.value) setUnavailable(false);
              }}
              disabled={!plazas.plazas || plazas.plazas.length === 0}
              aria-describedby={unavailable ? "login-plaza-unavailable" : undefined}
              className="mt-1 w-full rounded-lg border border-black/10 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-mp-navy"
            >
              <option value="">{plazas.plazas ? "Elige tu plaza" : "Cargando plazas…"}</option>
              {plazas.plazas?.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.city ? `${p.name} · ${p.city}` : p.name}
                </option>
              ))}
            </select>
            {unavailable && (
              <p id="login-plaza-unavailable" role="status" className="mt-1 text-xs font-semibold text-red-700">
                La plaza que elegiste ya no está disponible. Elige otra o comunícate con la administración de tu plaza.
              </p>
            )}
            {plazas.plazas?.length === 0 && (
              <p role="status" className="mt-1 text-xs text-mp-navy/70">Todavía no hay plazas disponibles.</p>
            )}
            {plazas.failed && (
              <p role="alert" className="mt-1 text-xs text-red-600">
                No pudimos cargar las plazas.{" "}
                <button type="button" onClick={plazas.reload} className="font-bold underline">Reintentar</button>
              </p>
            )}
            <p className="mt-1 text-[11px] text-mp-navy/70">Tu cuenta y tus puntos son de la plaza donde te registraste.</p>
          </div>
          <div>
            <label htmlFor="login-email" className="text-xs font-semibold text-mp-navy/70">Correo</label>
            <input
              id="login-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-lg border border-black/10 px-3.5 py-2.5 text-sm outline-none focus:border-mp-navy"
            />
          </div>
          <div>
            <label htmlFor="login-password" className="text-xs font-semibold text-mp-navy/70">Contraseña</label>
            <input
              id="login-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-lg border border-black/10 px-3.5 py-2.5 text-sm outline-none focus:border-mp-navy"
            />
          </div>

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
