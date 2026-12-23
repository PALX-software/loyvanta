"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import SessionNotice from "../components/SessionNotice";
import { loginErrorMessage } from "../lib/loginError";
import { apiFetch, RETAILER_TOKEN_KEY, setToken } from "../lib/api";

export default function RetailerLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const data = await apiFetch<{ token: string; retailer: { mustChangePassword: boolean } }>("/retailer/auth/login", RETAILER_TOKEN_KEY, {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      setToken(RETAILER_TOKEN_KEY, data.token);
      router.push(data.retailer.mustChangePassword ? "/comercio/contrasena" : "/comercio/dashboard");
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
        <h1 className="mt-1 text-xl font-bold text-mp-navy">Panel de comercio</h1>
        <p className="mt-1 text-sm text-mp-navy/50">Acceso para locatarios.</p>

        <SessionNotice />

        <div className="mt-6 space-y-4">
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
