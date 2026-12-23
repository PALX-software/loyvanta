import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Aviso de privacidad",
  description: "Aviso de privacidad simplificado del formulario de contacto de Loyvanta by Zeqhora.",
  alternates: { canonical: "/aviso-de-privacidad/" },
};

// Datos pendientes de confirmar por el responsable antes de publicar en producción.
const PRIVACY_EMAIL = "[correo de privacidad pendiente]";
const LAST_UPDATED = "23 de diciembre de 2026";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-display text-headline-sm text-lv-on-surface">{title}</h2>
      <div className="flex flex-col gap-2 text-body-md text-lv-on-surface-variant">{children}</div>
    </section>
  );
}

function Pending({ children }: { children: ReactNode }) {
  return (
    <mark className="rounded-lv-sm bg-lv-secondary-container px-1 font-semibold text-lv-on-secondary-container">{children}</mark>
  );
}

export default function AvisoDePrivacidad() {
  return (
    <div className="flex min-h-screen flex-col bg-lv-surface font-body text-lv-on-surface">
      <header className="border-b border-lv-outline-variant bg-lv-surface-container-lowest">
        <div className="mx-auto flex h-16 max-w-[820px] items-center px-4 md:px-8">
          <Link href="/" className="font-display text-title-lg text-lv-on-surface">
            Loyvanta
          </Link>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[820px] flex-1 flex-col gap-8 px-4 py-8 md:px-8 md:py-12">
        <div className="flex flex-col gap-2">
          <h1 className="text-balance font-display text-headline-lg-mobile text-lv-on-surface md:text-headline-lg">
            Aviso de privacidad simplificado
          </h1>
          <p className="text-body-sm text-lv-on-surface-variant">Última actualización: {LAST_UPDATED}</p>
        </div>

        <Section title="Responsable">
          <p>
            <strong className="text-lv-on-surface">Loyvanta by Zeqhora</strong> es responsable del tratamiento de los datos personales
            que nos compartes en el formulario de contacto de este sitio, conforme a la Ley Federal de Protección de Datos
            Personales en Posesión de los Particulares.
          </p>
        </Section>

        <Section title="Datos que recabamos">
          <p>Del formulario «Agenda una demo»:</p>
          <ul className="list-disc pl-6">
            <li>Nombre, plaza o empresa, ciudad y número de locales.</li>
            <li>Correo electrónico y, si lo compartes, número de WhatsApp.</li>
            <li>Tu rol (administración de plaza, locatario u otro), el plan que te interesa y tu mensaje.</li>
          </ul>
          <p>
            Para prevenir abusos también registramos la fecha de envío, el tipo de navegador y una huella cifrada de la dirección IP.
            No guardamos la dirección IP. No solicitamos datos personales sensibles ni financieros.
          </p>
        </Section>

        <Section title="Para qué los usamos">
          <p>
            Finalidad principal: contactarte para agendar una demostración de Loyvanta y, si lo pides, enviarte información o una
            cotización.
          </p>
          <p>No usamos tus datos para finalidades secundarias ni para enviarte publicidad.</p>
        </Section>

        <Section title="Con quién los compartimos">
          <p>
            No transferimos tus datos a terceros. Solo los tratan, por cuenta nuestra, los proveedores que alojan el sitio y la base
            de datos, quienes deben mantenerlos confidenciales y no pueden usarlos para fines propios.
          </p>
        </Section>

        <Section title="Tus derechos (ARCO) y revocación del consentimiento">
          <p>
            Puedes acceder a tus datos, rectificarlos, cancelarlos u oponerte a su tratamiento, así como revocar tu consentimiento,
            escribiendo a <Pending>{PRIVACY_EMAIL}</Pending>. Indica tu nombre, el correo con el que enviaste el formulario y lo que
            solicitas. Te responderemos en los plazos que marca la ley.
          </p>
        </Section>

        <Section title="Conservación">
          <p>
            Conservamos tus datos mientras atendemos tu solicitud y hasta 12 meses después del último contacto. Después los
            eliminamos, salvo que antes nos pidas cancelarlos.
          </p>
        </Section>

        <Section title="Cambios a este aviso">
          <p>
            Publicaremos cualquier cambio en esta misma página, con su fecha de actualización.
          </p>
        </Section>

        <p>
          <Link href="/" className="text-label-lg text-lv-primary underline underline-offset-2">
            Volver al inicio
          </Link>
        </p>
      </main>

      <footer className="border-t border-lv-outline-variant bg-lv-surface-container-lowest">
        <div className="mx-auto max-w-[820px] px-4 py-6 text-body-sm text-lv-on-surface-variant md:px-8">
          © {new Date().getFullYear()} Loyvanta by Zeqhora
        </div>
      </footer>
    </div>
  );
}
