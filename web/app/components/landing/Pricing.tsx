"use client";

import Link from "next/link";
import { useState } from "react";
import { CheckIcon } from "./icons";

type Plan = {
  name: string;
  badge: string;
  description: string;
  monthly: number;
  annual: number;
  features: string[];
  cta: string;
  href: string;
  highlighted?: boolean;
};

// Precios en MXN por mes; el anual muestra el equivalente mensual con 20% de descuento.
const PLANS: Plan[] = [
  {
    name: "Plan Básico",
    badge: "Por local",
    description: "Ideal para locatarios que se suman al club de la plaza por primera vez.",
    monthly: 290,
    annual: 230,
    features: ["Regla base de 5 pts / $20 MXN", "Hasta 2 recompensas activas", "Vista de locatario simple con QR"],
    cta: "Empezar con Básico",
    href: "/comercio",
  },
  {
    name: "Plan Pro",
    badge: "Más elegido",
    description: "Para locales con alta recurrencia que buscan multiplicar ventas con retos y bonos.",
    monthly: 590,
    annual: 470,
    features: ["Recompensas y vales ilimitados", "Multiplicadores y retos por día", "Analítica de ticket medio y canjes"],
    cta: "Elegir Plan Pro",
    href: "/comercio",
    highlighted: true,
  },
  {
    name: "Plan Plaza",
    badge: "Administración",
    description: "Control integral para administradores de centros y plazas comerciales.",
    monthly: 1990,
    annual: 1590,
    features: ["Mapeo 3D navegable hasta 40 locales", "Reglas globales y niveles de socio", "App móvil personalizada para clientes"],
    cta: "Solicitar Plan Plaza",
    href: "/admin",
  },
];

const mxn = (value: number) => `$${value.toLocaleString("es-MX")}`;

export default function Pricing() {
  const [annual, setAnnual] = useState(false);

  const toggle = (isAnnual: boolean, label: string) => (
    <button
      type="button"
      aria-pressed={annual === isAnnual}
      onClick={() => setAnnual(isAnnual)}
      className={`rounded-full px-4 py-1 text-label-md transition-colors duration-150 ease-state-change ${
        annual === isAnnual ? "bg-lv-primary text-lv-on-primary" : "text-lv-on-surface-variant hover:text-lv-on-surface"
      }`}
    >
      {label}
    </button>
  );

  return (
    <section id="precios" className="mx-auto flex max-w-[1280px] flex-col gap-6 px-4 py-8 md:px-8 md:py-16">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-balance font-display text-headline-lg-mobile text-lv-on-surface md:text-headline-lg">
            Planes transparentes en pesos mexicanos
          </h2>
          <p className="mt-1 text-body-md text-lv-on-surface-variant">
            Elige el plan por local o para la administración completa de tu plaza.
          </p>
        </div>
        <div
          role="group"
          aria-label="Periodicidad de pago"
          className="inline-flex items-center gap-1 rounded-full border border-lv-outline-variant bg-lv-surface-container p-1"
        >
          {toggle(false, "Mensual")}
          {toggle(true, "Anual (-20%)")}
        </div>
      </div>

      <p className="sr-only" aria-live="polite">
        {annual ? "Mostrando precios con pago anual" : "Mostrando precios con pago mensual"}
      </p>
      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-3">
        {PLANS.map((plan) => {
          const dark = plan.highlighted;
          return (
            <article
              key={plan.name}
              className={`flex h-full flex-col justify-between gap-6 rounded-lv-lg p-6 ${
                dark ? "bg-lv-primary text-lv-on-primary" : "border border-lv-outline-variant bg-lv-surface-container-lowest"
              }`}
            >
              <div className="flex flex-col gap-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className={`font-display text-headline-md ${dark ? "text-lv-on-primary" : "text-lv-on-surface"}`}>
                    {plan.name}
                  </h3>
                  <span
                    className={`rounded-full px-3 py-1 text-label-sm ${
                      plan.badge === "Administración"
                        ? "bg-lv-surface-variant text-lv-primary"
                        : "bg-lv-secondary-container text-lv-on-secondary-container"
                    }`}
                  >
                    {plan.badge}
                  </span>
                </div>
                <p className={`text-pretty text-body-md ${dark ? "text-lv-on-primary-container" : "text-lv-on-surface-variant"}`}>
                  {plan.description}
                </p>
                <p className="flex items-baseline gap-1 pt-2">
                  <span
                    className={`font-display text-display-lg-mobile tabular-nums md:text-display-lg ${dark ? "text-lv-on-primary" : "text-lv-on-surface"}`}
                  >
                    {mxn(annual ? plan.annual : plan.monthly)}
                  </span>
                  <span className={`text-body-sm ${dark ? "text-lv-on-primary-container" : "text-lv-on-surface-variant"}`}>
                    MXN / mes{annual ? " · pago anual" : ""}
                  </span>
                </p>
                <ul
                  className={`flex flex-col gap-2 border-t pt-4 ${dark ? "border-lv-primary-container" : "border-lv-outline-variant"}`}
                >
                  {plan.features.map((feature) => (
                    <li key={feature} className={`flex items-center gap-2 text-body-md ${dark ? "text-lv-on-primary" : "text-lv-on-surface"}`}>
                      <CheckIcon className={`h-5 w-5 shrink-0 ${dark ? "text-lv-on-primary-container" : "text-lv-primary"}`} />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <Link
                href={plan.href}
                className={`inline-flex w-full items-center justify-center rounded-lv-md px-5 py-3 text-label-lg transition-colors duration-150 ease-state-change ${
                  dark
                    ? "bg-lv-surface-container-lowest text-lv-primary hover:bg-lv-surface-container-low"
                    : "border border-lv-outline-variant bg-lv-surface-container-lowest text-lv-on-surface hover:bg-lv-surface-container-low"
                }`}
              >
                {plan.cta}
              </Link>
            </article>
          );
        })}
      </div>
    </section>
  );
}
