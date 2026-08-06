"use client";

import { useEffect, useState } from "react";
import { ADMIN_TOKEN_KEY, apiFetch } from "../../../lib/api";

interface Metrics {
  pointsIssued: number;
  pointsRedeemed: number;
  totalMembers: number;
  totalVisits: number;
}

export default function ReportesPage() {
  const [metrics, setMetrics] = useState<Metrics | null>(null);

  useEffect(() => {
    apiFetch<Metrics>("/admin/metrics", ADMIN_TOKEN_KEY).then(setMetrics);
  }, []);

  if (!metrics) return <div className="p-10 text-mp-navy/60">Cargando...</div>;

  const netLiability = metrics.pointsIssued - metrics.pointsRedeemed;

  return (
    <div className="mx-auto max-w-6xl px-8 py-10">
      <h1 className="text-2xl font-bold text-mp-navy">Reportes Financieros</h1>
      <p className="mt-2 text-sm text-mp-navy/60">
        Resumen del pasivo de puntos y actividad económica del programa de lealtad.
      </p>

      <div className="mt-8 grid gap-5 sm:grid-cols-3">
        <div className="rounded-2xl bg-white p-6 shadow-sm">
          <p className="text-xs font-semibold text-mp-navy/50">Puntos emitidos (histórico)</p>
          <p className="mt-2 text-3xl font-bold text-mp-navy">{metrics.pointsIssued.toLocaleString("es-MX")}</p>
        </div>
        <div className="rounded-2xl bg-white p-6 shadow-sm">
          <p className="text-xs font-semibold text-mp-navy/50">Puntos canjeados (histórico)</p>
          <p className="mt-2 text-3xl font-bold text-mp-navy">{metrics.pointsRedeemed.toLocaleString("es-MX")}</p>
        </div>
        <div className="rounded-2xl bg-mp-navy p-6 text-white shadow-sm">
          <p className="text-xs font-semibold text-white/60">Pasivo neto de puntos</p>
          <p className="mt-2 text-3xl font-bold text-mp-gold">{netLiability.toLocaleString("es-MX")}</p>
          <p className="mt-1 text-[11px] text-white/40">Puntos en circulación aún no canjeados</p>
        </div>
      </div>

      <div className="mt-8 rounded-2xl bg-white p-6 shadow-sm">
        <p className="text-sm font-bold text-mp-navy">Nota</p>
        <p className="mt-2 text-sm text-mp-navy/60">
          {metrics.totalMembers.toLocaleString("es-MX")} miembros han generado {metrics.totalVisits.toLocaleString("es-MX")}{" "}
          visitas registradas en el ecosistema hasta la fecha.
        </p>
      </div>
    </div>
  );
}
