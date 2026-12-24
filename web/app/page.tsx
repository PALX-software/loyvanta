import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import ContactForm from "./components/landing/ContactForm";
import ContactLink from "./components/landing/ContactLink";
import Pricing from "./components/landing/Pricing";
import { focusRing } from "./components/landing/styles";
import { ArrowDownIcon, CheckIcon, MapIcon, PhoneIcon, ReceiptIcon, StorefrontIcon } from "./components/landing/icons";
import { PROFILES, type ProfileId } from "./lib/profiles";

// Landing basada en el diseño oficial de Stitch ("Landing page — Loyvanta").
// Solo describe funciones que existen hoy en el producto (server/src es la fuente de verdad).
export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

const STEPS = [
  {
    title: "La plaza suma a sus locales",
    description: "La administración da de alta los locales participantes y define cuántos puntos otorga cada peso de compra en cada uno.",
  },
  {
    title: "El socio suma puntos en caja",
    description: "El locatario captura el código de socio (aparece junto a su QR) y registra el monto de la compra desde su celular o computadora.",
  },
  {
    title: "Canjes dentro de la plaza",
    description: "El socio canjea sus puntos por recompensas del catálogo. La plaza ve visitas y puntos por local, y cada locatario ve las visitas y los clientes únicos de su local.",
  },
];

const PROFILE_STYLE: Record<ProfileId, { Icon: typeof MapIcon; tone: string }> = {
  socio: { Icon: PhoneIcon, tone: "bg-lv-surface-variant text-lv-primary" },
  locatario: { Icon: ReceiptIcon, tone: "bg-lv-secondary-container text-lv-on-secondary-container" },
  plaza: { Icon: MapIcon, tone: "bg-lv-surface-variant text-lv-primary" },
};

const navLink = `rounded-sm text-label-lg text-lv-on-surface-variant transition-colors duration-150 ease-state-change hover:text-lv-on-surface ${focusRing}`;
const outlineButton = `rounded-lv-md border border-lv-outline-variant bg-lv-surface-container-lowest text-lv-on-surface transition-colors duration-150 ease-state-change hover:bg-lv-surface-container-low ${focusRing}`;
const primaryButton = `rounded-lv-md bg-lv-primary text-lv-on-primary transition-colors duration-150 ease-state-change hover:bg-lv-primary-container ${focusRing}`;
const sectionTitle = "text-balance font-display text-headline-lg-mobile text-lv-on-surface md:text-headline-lg";

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col bg-lv-surface font-body text-lv-on-surface">
      <header className="sticky top-0 z-30 border-b border-lv-outline-variant bg-lv-surface-container-lowest">
        <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-6 px-4 md:px-8">
          <div className="flex items-center gap-8">
            <Link href="/" className={`flex items-center gap-2 rounded-lv-md text-lv-primary ${focusRing}`}>
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-lv-md bg-lv-primary text-lv-on-primary">
                <StorefrontIcon className="h-5 w-5" />
              </span>
              <span className="font-display text-title-lg text-lv-on-surface">Loyvanta</span>
            </Link>
            <nav aria-label="Secciones de la página" className="hidden items-center gap-5 md:flex">
              <a href="#como-funciona" className={navLink}>Cómo funciona</a>
              <a href="#perfiles" className={navLink}>Perfiles</a>
              <a href="#precios" className={navLink}>Precios</a>
            </nav>
          </div>
          <div className="flex items-center gap-4">
            <a href="#perfiles" className={navLink}>Entrar</a>
            <ContactLink intent={{}} className={`${primaryButton} px-4 py-2 text-label-md`}>
              Solicita una demo
            </ContactLink>
          </div>
        </div>
      </header>

      <main className="flex-1">
        <section className="mx-auto grid max-w-[1280px] grid-cols-1 items-center gap-6 px-4 py-8 md:px-8 md:py-16 lg:grid-cols-12">
          <div className="flex flex-col gap-5 lg:col-span-6">
            <span className="self-start rounded-full bg-lv-secondary-container px-3 py-1 text-label-md text-lv-on-secondary-container">
              Programa de lealtad para plazas comerciales
            </span>
            <h1 className="text-balance font-display text-display-lg-mobile text-lv-on-surface md:text-display-lg">
              Fideliza toda tu plaza desde un solo club
            </h1>
            <p className="max-w-prose text-pretty text-body-lg text-lv-on-surface-variant">
              Tus visitantes suman puntos en cada local participante y los canjean por recompensas. Tú ves qué locales
              generan más visitas y puntos, sin instalar nada en caja.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <ContactLink
                intent={{ role: "PLAZA_ADMIN" }}
                className={`${primaryButton} inline-flex items-center gap-1 px-6 py-3 text-label-lg`}
              >
                Solicita una demo para tu plaza
                <ArrowDownIcon className="h-4 w-4" />
              </ContactLink>
              <ContactLink intent={{ role: "RETAILER" }} className={`${outlineButton} inline-flex items-center px-6 py-3 text-label-lg`}>
                ¿Tienes un local? Escríbenos
              </ContactLink>
            </div>
          </div>

          <div className="lg:col-span-6">
            <figure className="flex flex-col gap-3 rounded-lv-lg border border-lv-outline-variant bg-lv-surface-container-lowest p-3">
              <Image
                src="/landing/plaza-3d.webp"
                alt="Ilustración conceptual de una plaza comercial con locales participantes resaltados"
                width={1376}
                height={768}
                fetchPriority="high"
                loading="eager"
                className="h-72 w-full rounded-lv-md object-cover"
              />
              <figcaption className="px-1 text-body-sm text-lv-on-surface-variant">Ilustración conceptual</figcaption>
            </figure>
          </div>
        </section>

        <section id="como-funciona" aria-labelledby="como-funciona-titulo" className="scroll-mt-16 border-y border-lv-outline-variant bg-lv-surface-container-low">
          <div className="mx-auto flex max-w-[1280px] flex-col gap-6 px-4 py-8 md:px-8 md:py-16">
            <div>
              <h2 id="como-funciona-titulo" className={sectionTitle}>Cómo funciona</h2>
              <p className="mt-1 text-body-md text-lv-on-surface-variant">
                En tres pasos y sin conectarse a tu punto de venta.
              </p>
            </div>
            <ol className="grid grid-cols-1 items-stretch gap-6 md:grid-cols-3">
              {STEPS.map(({ title, description }, index) => (
                <li
                  key={title}
                  className="flex h-full flex-col gap-3 rounded-lv-lg border border-lv-outline-variant bg-lv-surface-container-lowest p-6"
                >
                  <span
                    aria-hidden="true"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-lv-primary font-display text-title-lg text-lv-on-primary"
                  >
                    {index + 1}
                  </span>
                  <h3 className="text-title-lg text-lv-on-surface">
                    <span className="sr-only">Paso {index + 1}: </span>
                    {title}
                  </h3>
                  <p className="text-pretty text-body-md text-lv-on-surface-variant">{description}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="perfiles" aria-labelledby="perfiles-titulo" className="scroll-mt-16">
          <div className="mx-auto flex max-w-[1280px] flex-col gap-6 px-4 py-8 md:px-8 md:py-16">
            <div>
              <h2 id="perfiles-titulo" className={sectionTitle}>Socio, locatario o plaza: ¿cuál eres tú?</h2>
              <p className="mt-1 text-body-md text-lv-on-surface-variant">
                Cada perfil tiene su propio acceso. Los socios no pagan; los locatarios y las plazas contratan un plan.
              </p>
            </div>
            {/* En escritorio cada tarjeta usa subgrid para alinear descripción, funciones, pago y botón. */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              {PROFILES.map(({ id, name, who, does, pays, loginPath }) => {
                const { Icon, tone } = PROFILE_STYLE[id];
                return (
                  <article
                    key={id}
                    className="flex flex-col gap-4 rounded-lv-lg border border-lv-outline-variant bg-lv-surface-container-lowest p-6 lg:row-span-5 lg:grid lg:grid-rows-subgrid"
                  >
                    <div className="flex items-center gap-3">
                      <span className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lv-md ${tone}`}>
                        <Icon className="h-5 w-5" />
                      </span>
                      <h3 className="font-display text-headline-md text-lv-on-surface">{name}</h3>
                    </div>
                    <p className="text-pretty text-body-md text-lv-on-surface-variant">{who}</p>
                    <ul className="flex flex-col gap-2 border-t border-lv-outline-variant pt-4">
                      {does.map((item) => (
                        <li key={item} className="flex items-start gap-2 text-body-md text-lv-on-surface">
                          <CheckIcon className="mt-0.5 h-5 w-5 shrink-0 text-lv-primary" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="text-label-lg text-lv-on-surface">{pays}</p>
                    <Link href={loginPath} className={`${outlineButton} inline-flex w-full items-center justify-center self-end px-5 py-3 text-label-lg`}>
                      Entrar como {name.toLowerCase()}
                    </Link>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <div className="border-t border-lv-outline-variant">
          <Pricing />
        </div>

        <ContactForm />
      </main>

      <footer className="border-t border-lv-outline-variant bg-lv-surface-container-lowest">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-4 px-4 py-6 md:px-8">
          <span className="text-body-sm text-lv-on-surface-variant">
            © {new Date().getFullYear()} Loyvanta by Zeqhora · Programa de lealtad para plazas comerciales
          </span>
          <nav aria-label="Información legal" className="flex items-center gap-5">
            <Link href="/aviso-de-privacidad" className={navLink.replace("text-label-lg", "text-label-md")}>
              Aviso de privacidad
            </Link>
            <Link href="/eliminar-cuenta" className={navLink.replace("text-label-lg", "text-label-md")}>
              Eliminar cuenta de socio
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
