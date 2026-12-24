"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import AuthFrame from "../components/portal/AuthFrame";
import { card, field, fieldLabel, primaryButton } from "../components/portal/styles";
import SessionNotice from "../components/SessionNotice";
import { loginErrorMessage } from "../lib/loginError";
import { ADMIN_TOKEN_KEY, apiFetch, setToken } from "../lib/api";

export default function AdminLoginPage() {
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
      const data = await apiFetch<{ token: string; admin: { mustChangePassword: boolean } }>("/admin/auth/login", ADMIN_TOKEN_KEY, {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      setToken(ADMIN_TOKEN_KEY, data.token);
      router.push(data.admin.mustChangePassword ? "/admin/contrasena" : "/admin/dashboard");
    } catch (err) {
      setError(loginErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthFrame headline="Administra el programa de lealtad de tu plaza" profile="plaza">
      <form onSubmit={handleSubmit} className={`p-6 sm:p-8 ${card}`}>
        <h1 className="font-display text-headline-md text-lv-on-surface">Portal de administración de la plaza</h1>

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
