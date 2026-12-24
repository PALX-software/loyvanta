"use client";

import { useState } from "react";
import ContactLink from "./ContactLink";
import { focusRing, withIva } from "./styles";
import { CheckIcon } from "./icons";
import type { LeadPlan } from "./leadIntent";

type Plan = {
  id: LeadPlan;
  name: string;
  badge: string;
  description: string;
  /** Precio mensual con pago mes a mes, en MXN antes de IVA. */
  monthly: number;
  /** Total que se cobra con pago anual, en MXN antes de IVA (múltiplo de 12). */
  annualTotal: number;
  features: string[];
  highlighted?: boolean;
};

// Solo funciones que existen hoy en el producto (server/src es la fuente de verdad).
const PLANS: Plan[] = [
  {
    id: "BASICO",
    name: "Plan Básico",
    badge: "Por local",
    description: "Para locatarios que se suman al club de su plaza.",
    monthly: 290,
    annualTotal: 2760,
    features: [
      "Registro de compras con el código de socio",
      "Puntos por cada peso de compra, según la regla que fija tu plaza",
      "Visitas y clientes únicos de tu local",
    ],
  },
  {
    id: "PRO",
    name: "Plan Pro",
    badge: "Por local",
    description: "Para locales que quieren medir su recompra.",
    monthly: 590,
    annualTotal: 5640,
    features: [
      "Todo lo del Plan Básico",
      "Tasa de recompra de tus clientes",
      "Visitas por día de la semana",
    ],
    highlighted: true,
  },
  {
    id: "PLAZA",
    name: "Plan Plaza",
    badge: "Administración",
    description: "Para administradores de centros y plazas comerciales.",
    monthly: 1990,
    annualTotal: 19080,
    features: [
      "Alta de locales participantes y su regla de puntos",
      "Niveles automáticos de socio: Silver, Gold y Platinum",
      "Métricas de la plaza: socios, visitas por local y puntos emitidos y canjeados",
      "Horarios con más actividad en la plaza",
      "Alertas de compras atípicas para revisión",
    ],
  },
];

const mxn = (value: number) => `$${value.toLocaleString("es-MX")}`;

// Dentro de la tarjeta oscura (Plan Pro) el anillo es claro y su separación usa el fondo de la tarjeta.
const focusRingOnDark =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lv-on-primary focus-visible:ring-offset-2 focus-visible:ring-offset-lv-primary";

export default function Pricing() {
  const [annual, setAnnual] = useState(false);

  const toggle = (isAnnual: boolean, label: string) => (
    <button
      type="button"
      aria-pressed={annual === isAnnual}
      onClick={() => setAnnual(isAnnual)}
      className={`rounded-full px-4 py-1 text-label-md transition-colors duration-150 ease-state-change ${focusRing} ${
        annual === isAnnual ? "bg-lv-primary text-lv-on-primary" : "text-lv-on-surface-variant hover:text-lv-on-surface"
      }`}
    >
      {label}
    </button>
  );

  return (
    <section id="precios" aria-labelledby="precios-titulo" className="scroll-mt-16 mx-auto flex max-w-[1280px] flex-col gap-6 px-4 py-8 md:px-8 md:py-16">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="precios-titulo" className="text-balance font-display text-headline-lg-mobile text-lv-on-surface md:text-headline-lg">
            Planes en pesos mexicanos
          </h2>
          <p className="mt-1 text-body-md text-lv-on-surface-variant">
            Un plan por local para locatarios, o el Plan Plaza para la administración. Los socios no pagan nada.
          </p>
        </div>
        <div
          role="group"
          aria-label="Periodicidad de pago"
          className="inline-flex items-center gap-1 rounded-full border border-lv-outline-variant bg-lv-surface-container p-1"
        >
          {toggle(false, "Mensual")}
          {toggle(true, "Anual (ahorra más del 20\u00a0%)")}
        </div>
      </div>

      <p className="sr-only" aria-live="polite">
        {annual ? "Mostrando precios con pago anual" : "Mostrando precios con pago mensual"}
      </p>
      {/* En escritorio cada tarjeta usa subgrid: título, descripción, precio, funciones y botón
          quedan alineados entre las tres aunque los textos tengan distinto largo. */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {PLANS.map((plan) => {
          const dark = plan.highlighted;
          const perMonth = annual ? plan.annualTotal / 12 : plan.monthly;
          const savings = plan.monthly * 12 - plan.annualTotal;
          const muted = dark ? "text-lv-on-primary-container" : "text-lv-on-surface-variant";
          return (
            <article
              key={plan.id}
              className={`flex flex-col gap-4 rounded-lv-lg p-6 lg:row-span-5 lg:grid lg:grid-rows-subgrid lg:gap-4 ${
                dark ? "border border-lv-primary bg-lv-primary text-lv-on-primary" : "border border-lv-outline-variant bg-lv-surface-container-lowest"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className={`font-display text-headline-md ${dark ? "text-lv-on-primary" : "text-lv-on-surface"}`}>{plan.name}</h3>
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
              <p className={`text-pretty text-body-md ${muted}`}>{plan.description}</p>
              <div className="flex flex-col gap-1">
                <p className="flex flex-wrap items-baseline gap-x-1">
                  <span
                    className={`font-display text-display-lg-mobile tabular-nums md:text-display-lg ${dark ? "text-lv-on-primary" : "text-lv-on-surface"}`}
                  >
                    {mxn(perMonth)}
                  </span>
                  <span className={`text-body-sm ${muted}`}>{annual ? "MXN + IVA al mes (pago anual)" : "MXN + IVA al mes"}</span>
                </p>
                <p className={`text-body-sm tabular-nums ${muted}`}>{withIva(perMonth)} con IVA</p>
                <p className={`text-body-sm tabular-nums ${muted}`}>
                  {annual
                    ? `Un solo pago de ${mxn(plan.annualTotal)} MXN + IVA al año (${withIva(plan.annualTotal)} con IVA) · ahorras ${mxn(savings)}`
                    : "Pago mes a mes"}
                </p>
              </div>
              <ul className={`flex flex-col gap-2 border-t pt-4 ${dark ? "border-lv-primary-container" : "border-lv-outline-variant"}`}>
                {plan.features.map((feature) => (
                  <li key={feature} className={`flex items-start gap-2 text-body-md ${dark ? "text-lv-on-primary" : "text-lv-on-surface"}`}>
                    <CheckIcon className={`mt-0.5 h-5 w-5 shrink-0 ${dark ? "text-lv-on-primary-container" : "text-lv-primary"}`} />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
              {/* Mismo borde de 1 px en las tres tarjetas (transparente en la oscura) para que
                  los botones tengan la misma altura y queden alineados. */}
              <ContactLink
                intent={{ plan: plan.id }}
                className={`inline-flex w-full items-center justify-center self-end rounded-lv-md px-5 py-3 text-label-lg transition-colors duration-150 ease-state-change ${
                  dark
                    ? `border border-transparent bg-lv-surface-container-lowest text-lv-primary hover:bg-lv-surface-container-low ${focusRingOnDark}`
                    : `border border-lv-outline-variant bg-lv-surface-container-lowest text-lv-on-surface hover:bg-lv-surface-container-low ${focusRing}`
                }`}
              >
                Solicitar información<span className="sr-only"> sobre el {plan.name}</span>
              </ContactLink>
            </article>
          );
        })}
      </div>
      <p className="text-body-sm text-lv-on-surface-variant">
        Precios en pesos mexicanos, más IVA, sujetos a cambio. El alcance de cada plan se confirma en la cotización.
      </p>
    </section>
  );
}
