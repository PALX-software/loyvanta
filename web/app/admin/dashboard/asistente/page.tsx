"use client";

import Link from "next/link";
import AssistantChat from "../../../components/AssistantChat";
import { ADMIN_TOKEN_KEY } from "../../../lib/api";

const suggestions = [
  "¿Cuáles fueron las 5 tiendas con más puntos otorgados este mes?",
  "¿Cómo se distribuyen los socios por nivel?",
  "¿Cuántas visitas registró la plaza esta semana comparado con la anterior?",
  "¿Qué campañas de lealtad están activas y cómo van?",
];

export default function AdminAsistentePage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-8 sm:py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-mp-navy">Asistente Loyvanta</h1>
          <p className="mt-2 text-sm text-mp-navy/60">
            Pregunta en lenguaje natural sobre las métricas de la plaza, locatarios, socios y campañas.
          </p>
        </div>
        <Link
          href="/admin/dashboard/asistente/metricas"
          className="rounded-lg border border-black/10 bg-white px-4 py-2 text-xs font-bold tracking-wide text-mp-navy hover:bg-black/5"
        >
          📈 MÉTRICAS DEL ASISTENTE
        </Link>
      </div>
      <div className="mt-6">
        <AssistantChat tokenKey={ADMIN_TOKEN_KEY} suggestions={suggestions} showMetrics />
      </div>
    </div>
  );
}
