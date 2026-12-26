"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import AuthFrame from "../../components/portal/AuthFrame";
import NoticeGate from "../../components/portal/NoticeGate";
import PlazaSelect from "../../components/portal/PlazaSelect";
import { card, primaryButton, textLink } from "../../components/portal/styles";
import TextField from "../../components/portal/TextField";
import { apiFetch, errorText, MEMBER_TOKEN_KEY, setToken } from "../../lib/api";
import { NOTICE_TEXT_VERSION } from "../../lib/memberNotice";
import { rememberPlaza, withPlaza } from "../../lib/plaza";
import { MIN_MEMBER_PASSWORD, registrationError } from "../../lib/registration";

export default function MemberRegisterPage() {
  return (
    <AuthFrame headline="Hazte socio y suma puntos en tu plaza" profile="socio">
      <div className={`p-6 sm:p-8 ${card}`}>
        <h1 className="font-display text-headline-md text-lv-on-surface">Crea tu cuenta de socio</h1>
        <div className="mt-1">
          <NoticeGate exact closed="El registro en la web todavía no está abierto.">
            <RegisterForm />
          </NoticeGate>
        </div>
      </div>
    </AuthFrame>
  );
}

function RegisterForm() {
  const router = useRouter();
  const [plazaSlug, setPlazaSlug] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [adult, setAdult] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const invalid = registrationError({ plazaSlug, name, email, password, adult });
    setError(invalid);
    if (invalid) return;
    setLoading(true);
    try {
      const data = await apiFetch<{ token: string }>("/auth/register", "", {
        method: "POST",
        body: JSON.stringify({ plazaSlug, name: name.trim(), email: email.trim(), password, adult, noticeVersion: NOTICE_TEXT_VERSION }),
      });
      rememberPlaza(plazaSlug);
      setToken(MEMBER_TOKEN_KEY, data.token);
      router.push("/miembro/dashboard");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }

  return (
      <form noValidate onSubmit={handleSubmit}>
        <p className="text-body-md text-lv-on-surface-variant">No tiene costo. Todos los datos son necesarios.</p>

        <div className="mt-6 space-y-4">
          <PlazaSelect value={plazaSlug} onChange={setPlazaSlug} hint="Tu cuenta y tus puntos serán de esta plaza." />
          <TextField label="Nombre completo" autoComplete="name" value={name} onChange={setName} />
          <TextField label="Correo" type="email" autoComplete="email" value={email} onChange={setEmail} />
          <TextField label={`Contraseña (mínimo ${MIN_MEMBER_PASSWORD} caracteres)`} type="password" autoComplete="new-password" value={password} onChange={setPassword} />

          <label className="flex items-start gap-3 text-body-md text-lv-on-surface">
            <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-lv-primary" />
            Tengo 18 años o más.
          </label>
          <p className="text-body-md text-lv-on-surface-variant">
            Usamos tus datos para darte tu cuenta y registrar tus puntos. Lee el{" "}
            <Link href="/aviso-de-privacidad/socios" target="_blank" className={`${textLink} underline`}>aviso de privacidad para socios</Link> antes de crearla.
          </p>

          {error && <p role="alert" className="text-body-md text-lv-error">{error}</p>}

          <button type="submit" disabled={loading} className={`w-full ${primaryButton}`}>
            {loading ? "Creando cuenta…" : "Crear cuenta"}
          </button>
          <div className="flex flex-col items-center text-body-md text-lv-on-surface-variant">
            <p>¿Ya eres socio? <Link href={withPlaza("/miembro", plazaSlug)} className={textLink}>Entra a tu cuenta</Link></p>
          </div>
        </div>
      </form>
  );
}
