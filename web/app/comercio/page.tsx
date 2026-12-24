"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import AuthFrame from "../components/portal/AuthFrame";
import { card, field, fieldLabel, primaryButton } from "../components/portal/styles";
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
    <AuthFrame headline="Registra compras y premia a tus clientes" profile="locatario">
      <form onSubmit={handleSubmit} className={`p-6 sm:p-8 ${card}`}>
        <h1 className="font-display text-headline-md text-lv-on-surface">Portal del locatario</h1>
        <p className="mt-1 text-body-md text-lv-on-surface-variant">Registra compras y consulta el desempeño de tu local.</p>

        <SessionNotice />

        <div className="mt-6 space-y-4">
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
    </AuthFrame>
  );
}
