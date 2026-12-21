"use client";

import AssistantChat from "../../../components/AssistantChat";
import { RETAILER_TOKEN_KEY } from "../../../lib/api";

const suggestions = [
  "¿Cómo van mis promociones activas?",
  "¿Cuántos clientes visitaron mi tienda esta semana?",
  "¿Qué nivel de socios visita más mi tienda?",
  "¿Cuántos puntos otorgué este mes?",
];

export default function ComercioAsistentePage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-8 sm:py-10">
      <h1 className="text-2xl font-bold">Asistente Loyvanta</h1>
      <p className="mt-2 text-sm text-black/50">
        Consulta el desempeño de tu tienda y tus promociones, o resuelve dudas sobre el programa de lealtad.
      </p>
      <div className="mt-6">
        <AssistantChat tokenKey={RETAILER_TOKEN_KEY} suggestions={suggestions} />
      </div>
    </div>
  );
}
