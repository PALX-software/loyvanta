"use client";

import AssistantChat from "../../../components/AssistantChat";
import { page, pageTitle } from "../../../components/portal/styles";
import { MEMBER_TOKEN_KEY } from "../../../lib/api";

const suggestions = [
  "¿Cuántos puntos me faltan para el siguiente nivel?",
  "¿Cómo gano y canjeo puntos?",
  "¿Qué cupones tengo activos y cuándo vencen?",
  "¿Cómo gano puntos más rápido?",
];

export default function MiembroAsistentePage() {
  return (
    <div className={page}>
      <div className="flex flex-col gap-1">
        <h1 className={pageTitle}>Asistente Loyvanta</h1>
        <p className="text-body-lg text-lv-on-surface-variant">
          Pregunta por tus puntos, tu nivel, tus cupones o cómo funciona el programa.
        </p>
      </div>
      <AssistantChat tokenKey={MEMBER_TOKEN_KEY} suggestions={suggestions} />
    </div>
  );
}
