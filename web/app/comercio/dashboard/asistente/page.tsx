"use client";

import AssistantChat from "../../../components/AssistantChat";
import { page } from "../../../components/portal/styles";
import { RETAILER_TOKEN_KEY } from "../../../lib/api";
import PageHeader from "../PageHeader";

const suggestions = [
  "¿Cómo van mis promociones activas?",
  "¿Cuántos clientes visitaron mi tienda esta semana?",
  "¿Qué nivel de socios visita más mi tienda?",
  "¿Cuántos puntos otorgué este mes?",
];

export default function ComercioAsistentePage() {
  return (
    <div className={page}>
      <PageHeader
        title="Asistente Loyvanta"
        description="Consulta el desempeño de tu tienda y tus promociones, o resuelve dudas sobre el programa de lealtad."
      />
      <AssistantChat tokenKey={RETAILER_TOKEN_KEY} suggestions={suggestions} />
    </div>
  );
}
