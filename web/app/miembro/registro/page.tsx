"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import AuthFrame from "../../components/portal/AuthFrame";
import PlazaSelect from "../../components/portal/PlazaSelect";
import { card, primaryButton, textLink } from "../../components/portal/styles";
import TextField from "../../components/portal/TextField";
import { apiFetch, MEMBER_TOKEN_KEY, setToken } from "../../lib/api";
import { rememberPlaza } from "../../lib/plaza";
import { MIN_MEMBER_PASSWORD, registrationError } from "../../lib/registration";

export default function MemberRegisterPage() {
  const router = useRouter();
  const [plazaSlug, setPlazaSlug] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const invalid = registrationError({ plazaSlug, name, email, password });
    setError(invalid);
    if (invalid) return;
    setLoading(true);
    try {
      const data = await apiFetch<{ token: string }>("/auth/register", "", {
        method: "POST",
        body: JSON.stringify({ plazaSlug, name: name.trim(), email: email.trim(), password }),
      });
      rememberPlaza(plazaSlug);
      setToken(MEMBER_TOKEN_KEY, data.token);
      router.push("/miembro/dashboard");
    } catch (err) {
      // Los errores de red llegan en inglés; los de la API ya son un texto en español.
      setError(err instanceof Error && !(err instanceof TypeError) ? err.message : "No pudimos conectar con el servidor. Revisa tu conexión e intenta de nuevo.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthFrame headline="Hazte socio y suma puntos en tu plaza" profile="socio">
      <form noValidate onSubmit={handleSubmit} className={`p-6 sm:p-8 ${card}`}>
        <h1 className="font-display text-headline-md text-lv-on-surface">Crea tu cuenta de socio</h1>
        <p className="mt-1 text-body-md text-lv-on-surface-variant">No tiene costo. Todos los datos son necesarios.</p>

        <div className="mt-6 space-y-4">
          <PlazaSelect value={plazaSlug} onChange={setPlazaSlug} hint="Tu cuenta y tus puntos serán de esta plaza." />
          <TextField label="Nombre completo" autoComplete="name" value={name} onChange={setName} />
          <TextField label="Correo" type="email" autoComplete="email" value={email} onChange={setEmail} />
          <TextField label={`Contraseña (mínimo ${MIN_MEMBER_PASSWORD} caracteres)`} type="password" autoComplete="new-password" value={password} onChange={setPassword} />

          {error && <p role="alert" className="text-body-md text-lv-error">{error}</p>}

          <button type="submit" disabled={loading} className={`w-full ${primaryButton}`}>
            {loading ? "Creando cuenta…" : "Crear cuenta"}
          </button>
          <div className="flex flex-col items-center text-body-md text-lv-on-surface-variant">
            <p>¿Ya eres socio? <Link href="/miembro" className={textLink}>Entra a tu cuenta</Link></p>
            <Link href="/aviso-de-privacidad" className={textLink}>Aviso de privacidad</Link>
          </div>
        </div>
      </form>
    </AuthFrame>
  );
}
