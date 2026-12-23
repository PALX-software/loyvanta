import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { PRIVACY_ADDRESS, PRIVACY_EMAIL, PRIVACY_RESPONSIBLE } from "./pending";

export const metadata: Metadata = {
  title: "Aviso de privacidad",
  description: "Aviso de privacidad del formulario de contacto de Loyvanta by Zeqhora.",
  alternates: { canonical: "/aviso-de-privacidad/" },
};

const LAST_UPDATED = "23 de diciembre de 2026";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-display text-headline-sm text-lv-on-surface">{title}</h2>
      <div className="flex flex-col gap-2 text-body-md text-lv-on-surface-variant">{children}</div>
    </section>
  );
}

function EmailLink() {
  return (
    <a className="font-semibold text-lv-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lv-primary" href={`mailto:${PRIVACY_EMAIL}`}>
      {PRIVACY_EMAIL}
    </a>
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
            Aviso de privacidad
          </h1>
          <p className="text-body-sm text-lv-on-surface-variant">Última actualización: {LAST_UPDATED}</p>
        </div>

        <Section title="Responsable">
          <p>
            <strong className="text-lv-on-surface">{PRIVACY_RESPONSIBLE}</strong>, persona física que opera la marca Loyvanta by Zeqhora, con
            domicilio en {PRIVACY_ADDRESS},
            es responsable del tratamiento de los datos personales que nos compartes en el formulario de contacto de este sitio,
            conforme a la Ley Federal de Protección de Datos Personales en Posesión de los Particulares.
          </p>
          <p>
            Para cualquier tema de privacidad escríbenos a <EmailLink />.
          </p>
        </Section>

        <Section title="Datos que recabamos">
          <p>Del formulario «Solicita una demo»:</p>
          <ul className="list-disc pl-6">
            <li>Nombre, plaza, local o empresa, ciudad y número de locales.</li>
            <li>Correo electrónico y, si lo compartes, número de WhatsApp.</li>
            <li>Tu rol (administración de plaza, locatario u otro), el plan que te interesa y tu mensaje.</li>
          </ul>
          <p>
            Para prevenir abusos también registramos la fecha de envío y de aceptación de este aviso, el identificador del navegador (user agent) y una huella
            cifrada (seudonimizada) de la dirección IP, a partir de la cual no podemos ver la dirección. No guardamos la dirección IP. No solicitamos datos personales
            sensibles ni financieros.
          </p>
        </Section>

        <Section title="Para qué los usamos">
          <p>
            Finalidad principal: contactarte para agendar una demostración de Loyvanta y, si lo pides, enviarte información o una
            cotización.
          </p>
          <p>No usamos tus datos para finalidades secundarias ni para enviarte publicidad.</p>
        </Section>

        <Section title="Con quién los compartimos y dónde se guardan">
          <p>
            No transferimos tus datos a terceros. Solo los tratan, por cuenta nuestra, los proveedores que alojan el sitio y la base
            de datos (encargados), quienes deben mantenerlos confidenciales y no pueden usarlos para fines propios.
          </p>
          <p>
            Estos proveedores pueden almacenar los datos en servidores ubicados fuera de México, principalmente en Estados Unidos.
          </p>
        </Section>

        <Section title="Cookies y rastreo">
          <p>
            Este sitio no usa cookies de publicidad ni herramientas de rastreo. Los portales de la plataforma solo guardan en tu
            navegador lo necesario para mantener tu sesión iniciada.
          </p>
        </Section>

        <Section title="Tus derechos (ARCO) y revocación del consentimiento">
          <p>
            Puedes acceder a tus datos, rectificarlos, cancelarlos u oponerte a su tratamiento, así como revocar tu consentimiento,
            escribiendo a <EmailLink />. Indica tu nombre, el correo con el que enviaste el formulario y lo que
            solicitas.
          </p>
          <p>
            Te responderemos en un máximo de 20 días hábiles y, si procede, lo haremos efectivo dentro de los 15 días hábiles
            siguientes. Podemos pedirte que acredites tu identidad.
          </p>
          <p>
            Si consideras que tu derecho a la protección de datos personales fue vulnerado, o no estás conforme con nuestra
            respuesta, puedes acudir a la autoridad de protección de datos personales (hoy, la Secretaría Anticorrupción y Buen
            Gobierno).
          </p>
        </Section>

        <Section title="Conservación">
          <p>
            Conservamos tus datos mientras atendemos tu solicitud y como máximo 12 meses desde que la enviaste. Cada mes eliminamos
            las solicitudes que superan ese plazo, salvo que antes nos pidas cancelarlas.
          </p>
        </Section>

        <Section title="Cambios a este aviso">
          <p>Publicaremos cualquier cambio en esta misma página, con su fecha de actualización.</p>
        </Section>

        <p>
          <Link href="/" className="text-label-lg text-lv-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lv-primary">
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
