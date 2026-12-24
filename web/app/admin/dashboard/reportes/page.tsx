"use client";

import PageHeader from "../../../components/portal/PageHeader";
import { card, page } from "../../../components/portal/styles";
import { LoadingState, useApiResource } from "../../../lib/resource";

interface Metrics {
  pointsIssued: number;
  pointsRedeemed: number;
  totalMembers: number;
  totalVisits: number;
}

const number = (value: number) => value.toLocaleString("es-MX");

export default function ReportesPage() {
  const resource = useApiResource<Metrics>("admin", "/admin/metrics");
  const metrics = resource.data;

  return (
    <div className={page}>
      <PageHeader title="Reportes" description="Resumen de los puntos del programa." />

      {!metrics ? (
        <LoadingState resource={resource} label="los reportes" />
      ) : (
        <>
          <div className="grid gap-6 md:grid-cols-3">
            <Total label="Puntos emitidos (histórico)" value={metrics.pointsIssued} />
            <Total label="Puntos canjeados (histórico)" value={metrics.pointsRedeemed} />
            <Total label="Puntos en circulación" value={metrics.pointsIssued - metrics.pointsRedeemed} hint="Emitidos aún no canjeados" highlight />
          </div>
          <p className={`p-6 text-body-lg text-lv-on-surface ${card}`}>
            Socios inscritos: {number(metrics.totalMembers)}. Visitas registradas en la plaza hasta la fecha: {number(metrics.totalVisits)}.
          </p>
        </>
      )}
    </div>
  );
}

function Total({ label, value, hint, highlight = false }: { label: string; value: number; hint?: string; highlight?: boolean }) {
  return (
    <div className={`flex flex-col gap-2 p-6 ${card}`}>
      <p className="text-body-md text-lv-on-surface-variant">{label}</p>
      <p className={`font-display text-headline-lg tabular-nums ${highlight ? "text-lv-primary" : "text-lv-on-surface"}`}>{number(value)}</p>
      {hint && <p className="text-body-md text-lv-on-surface-variant">{hint}</p>}
    </div>
  );
}
