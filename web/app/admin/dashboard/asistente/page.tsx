"use client";

import Link from "next/link";
import AssistantChat from "../../../components/AssistantChat";
import PageHeader from "../../../components/portal/PageHeader";
import { outlineButton, page } from "../../../components/portal/styles";
import { ADMIN_TOKEN_KEY } from "../../../lib/api";

const suggestions = [
  "¿Cuáles fueron las 5 tiendas con más puntos otorgados este mes?",
  "¿Cómo se distribuyen los socios por nivel?",
  "¿Cuántas visitas registró la plaza esta semana comparado con la anterior?",
  "¿Qué campañas de lealtad están activas y cómo van?",
];

export default function AdminAsistentePage() {
  return (
    <div className={page}>
      <PageHeader
        title="Asistente Loyvanta"
        description="Pregunta en lenguaje natural sobre las métricas de la plaza, locatarios, socios y campañas."
        action={<Link href="/admin/dashboard/asistente/metricas" className={outlineButton}>Ver métricas del asistente</Link>}
      />
      <AssistantChat tokenKey={ADMIN_TOKEN_KEY} suggestions={suggestions} showMetrics />
    </div>
  );
}
