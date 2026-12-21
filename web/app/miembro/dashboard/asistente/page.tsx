"use client";

import AssistantChat from "../../../components/AssistantChat";
import { MEMBER_TOKEN_KEY } from "../../../lib/api";

const suggestions = [
  "¿Cuántos puntos me faltan para el siguiente nivel?",
  "¿Cómo funciona Loyvanta Elite?",
  "¿Qué cupones tengo activos y cuándo vencen?",
  "¿Cómo gano puntos más rápido?",
];

export default function MiembroAsistentePage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-8 sm:py-10">
      <h1 className="text-2xl font-bold text-mp-navy">Asistente Loyvanta</h1>
      <p className="mt-2 text-sm text-mp-navy/60">
        Pregunta por tus puntos, tu nivel, tus cupones o cómo funciona el programa.
      </p>
      <div className="mt-6">
        <AssistantChat tokenKey={MEMBER_TOKEN_KEY} suggestions={suggestions} />
      </div>
    </div>
  );
}
