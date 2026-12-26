import type { Metadata } from "next";
import Link from "next/link";
import MemberNoticeLink from "../components/portal/MemberNoticeLink";
import { PRIVACY_EMAIL } from "../aviso-de-privacidad/pending";
import { card, primaryButton } from "../components/portal/styles";

export const metadata: Metadata = {
  title: "Eliminar tu cuenta de socio",
  description: "Cómo eliminar tu cuenta de socio de Loyvanta y qué pasa con tus datos.",
  alternates: { canonical: "/eliminar-cuenta/" },
};

const inlineLink = "font-semibold text-lv-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lv-primary";

/** Pública: las tiendas de apps piden una página web para eliminar la cuenta sin instalar la app. */
export default function EliminarCuenta() {
  return (
    <div className="flex min-h-screen flex-col bg-lv-surface font-body text-lv-on-surface">
      <header className="border-b border-lv-outline-variant bg-lv-surface-container-lowest">
        <div className="mx-auto flex h-16 max-w-[820px] items-center px-4 md:px-8">
          <Link href="/" className="font-display text-title-lg text-lv-on-surface">Loyvanta</Link>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-[820px] flex-1 flex-col gap-6 px-4 py-8 md:px-8 md:py-12">
        <h1 className="text-balance font-display text-headline-lg-mobile md:text-headline-lg">Eliminar tu cuenta de socio</h1>
        <section className={`flex flex-col gap-4 p-6 ${card}`}>
          <h2 className="font-display text-headline-sm">Cómo hacerlo</h2>
          <ol className="list-decimal space-y-1 pl-6 text-body-lg">
            <li>Entra a tu cuenta, en la app o en este sitio.</li>
            <li>Abre «Perfil» y elige «Eliminar mi cuenta».</li>
            <li>Confirma con tu contraseña.</li>
          </ol>
          <Link href="/miembro" className={`self-start ${primaryButton}`}>Entrar a mi cuenta</Link>
          <p className="text-body-md text-lv-on-surface-variant">
            Si no puedes entrar, escríbenos a <a className={inlineLink} href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a> desde el correo de tu cuenta e indica tu plaza.
          </p>
        </section>
        <section className="flex flex-col gap-2">
          <h2 className="font-display text-headline-sm">Qué pasa con tus datos</h2>
          <ul className="list-disc space-y-1 pl-6 text-body-md text-lv-on-surface-variant">
            <li>Se borran tu nombre, tu correo, tu código de socio, tu contraseña y tus conversaciones con el Asistente.</li>
            <li>Pierdes tus puntos y tus cupones sin usar. No se puede deshacer.</li>
            <li>Tus compras, visitas y canjes, y las alertas de compras atípicas, se conservan sin tu nombre ni tu correo, para los totales y la seguridad de la plaza.</li>
            <li>Si tienes cuenta en más de una plaza, cada una se elimina por separado.</li>
          </ul>
          <MemberNoticeLink />
        </section>
      </main>
    </div>
  );
}
