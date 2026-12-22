"use client";

import { useState } from "react";
import { ADMIN_TOKEN_KEY, apiFetch } from "../../../lib/api";
import { LoadingState, useApiResource } from "../../../lib/resource";

/* ---------- API contract: GET /admin/fraud-alerts?status=&page=&pageSize= ---------- */

interface AdminRef {
  id: string;
  email: string;
}

interface FraudAlert {
  id: string;
  kind: string;
  detail: Record<string, number>;
  createdAt: string;
  reviewedAt: string | null;
  reviewedBy: AdminRef | null;
  /** Últimos cambios de estatus, del más reciente al más antiguo. */
  history: { action: "REVIEWED" | "REOPENED"; at: string; admin: AdminRef }[];
  store: { id: string; name: string };
  member: { id: string; memberCode: string };
}

interface FraudAlertPage {
  page: number;
  pageSize: number;
  total: number;
  open: number;
  items: FraudAlert[];
}

const PAGE_SIZE = 20;

const STATUSES = [
  { key: "open", label: "Pendientes" },
  { key: "reviewed", label: "Revisadas" },
  { key: "all", label: "Todas" },
] as const;
type Status = (typeof STATUSES)[number]["key"];

const KIND_LABELS: Record<string, string> = {
  STORE_DAILY_MXN: "Límite diario de compras en tienda",
  PLAZA_DAILY_MXN: "Límite diario de compras en la plaza",
  // Alertas anteriores, cuando el límite se medía en puntos.
  STORE_DAILY_POINTS: "Límite diario de puntos en tienda",
  PLAZA_DAILY_POINTS: "Límite diario de puntos en la plaza",
  STORE_DAILY_PURCHASES: "Máximo de compras diarias en tienda",
  BURST: "Compras repetidas en poco tiempo",
  LARGE_TICKET: "Ticket de monto alto",
};

const number = new Intl.NumberFormat("es-MX");
const pesos = new Intl.NumberFormat("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const dateTime = (iso: string) =>
  new Date(iso).toLocaleString("es-MX", {
    timeZone: "America/Mexico_City",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const HISTORY_LABELS = { REVIEWED: "Revisada por", REOPENED: "Reabierta por" } as const;

function describe(alert: FraudAlert) {
  const d = alert.detail;
  switch (alert.kind) {
    case "STORE_DAILY_MXN":
    case "PLAZA_DAILY_MXN":
      return `Intentó $${pesos.format(d.attemptedMxn)} MXN con $${pesos.format(d.spentTodayMxn)} MXN ya registrados hoy (límite $${pesos.format(d.limitMxn)}).`;
    case "STORE_DAILY_POINTS":
    case "PLAZA_DAILY_POINTS":
      return `Intentó ${number.format(d.attempted)} pts con ${number.format(d.creditedToday)} pts ya acreditados hoy (límite ${number.format(d.limit)}).`;
    case "STORE_DAILY_PURCHASES":
      return `${number.format(d.purchasesToday)} compras registradas hoy (máximo ${number.format(d.limit)}).`;
    case "BURST":
      return `${number.format(d.purchases)} compras en ${number.format(d.windowMinutes)} min (aviso a partir de ${number.format(d.threshold + 1)}).`;
    case "LARGE_TICKET":
      return `Ticket de $${pesos.format(d.amountSpent)} MXN, ${number.format(d.pointsCredited)} pts acreditados (umbral $${pesos.format(d.thresholdMxn)}).`;
    default:
      return "";
  }
}

export default function AlertasPage() {
  const [status, setStatus] = useState<Status>("open");
  const [page, setPage] = useState(1);
  const [actionError, setActionError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const resource = useApiResource<FraudAlertPage>(
    "admin",
    `/admin/fraud-alerts?status=${status}&page=${page}&pageSize=${PAGE_SIZE}`
  );
  const data = resource.data;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  // After a reload the list may have shrunk (alerts reviewed elsewhere): go to the last page.
  if (data && data.items.length === 0 && page > totalPages) setPage(totalPages);

  function changeStatus(next: Status) {
    setStatus(next);
    setPage(1);
  }

  async function setReviewed(alert: FraudAlert, reviewed: boolean) {
    setActionError(null);
    setSavingId(alert.id);
    try {
      await apiFetch(`/admin/fraud-alerts/${alert.id}`, ADMIN_TOKEN_KEY, {
        method: "PATCH",
        body: JSON.stringify({ reviewed }),
      });
      // The last alert of a page may have moved to the other list.
      if (data && data.items.length === 1 && page > 1) setPage(page - 1);
      else resource.reload();
    } catch (err) {
      if (resource.isCurrentSession()) {
        setActionError(err instanceof Error ? err.message : "No se pudo actualizar la alerta.");
      }
    } finally {
      setSavingId(null);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-8 py-10">
      <h1 className="text-2xl font-bold text-mp-navy">Alertas de actividad</h1>
      <p className="mt-2 max-w-2xl text-sm text-mp-navy/60">
        Compras que alcanzaron un límite diario, registros repetidos en poco tiempo o tickets de monto alto. Revisa cada caso
        con el locatario antes de marcarlo como revisado.
      </p>

      <div className="mt-6 flex flex-wrap items-center gap-2" role="group" aria-label="Filtrar alertas">
        {STATUSES.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => changeStatus(s.key)}
            aria-pressed={status === s.key}
            className={`rounded-lg px-3 py-2 text-sm font-semibold ${
              status === s.key ? "bg-mp-navy text-white" : "text-mp-navy/70 hover:bg-black/5"
            }`}
          >
            {s.label}
            {s.key === "open" && data ? ` (${number.format(data.open)})` : ""}
          </button>
        ))}
      </div>

      {actionError && <p role="alert" className="mt-4 text-xs font-semibold text-red-600">{actionError}</p>}

      <div className="mt-6 rounded-2xl bg-white p-6 shadow-sm">
        {!data ? (
          <LoadingState resource={resource} label="las alertas" />
        ) : data.items.length === 0 ? (
          <p className="text-sm text-mp-navy/50">
            {status === "open" ? "No hay alertas pendientes de revisar." : "No hay alertas en esta vista."}
          </p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="text-xs font-semibold text-mp-navy/40">
                    <th className="pb-2">Fecha</th>
                    <th className="pb-2">Tipo</th>
                    <th className="pb-2">Tienda</th>
                    <th className="pb-2">Miembro</th>
                    <th className="pb-2">Detalle</th>
                    <th className="pb-2">Estatus</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((a) => (
                    <tr key={a.id} className="border-t border-black/5 align-top">
                      <td className="whitespace-nowrap py-2.5 text-mp-navy/70">
                        {dateTime(a.createdAt)}
                      </td>
                      <td className="py-2.5 font-medium text-mp-navy">{KIND_LABELS[a.kind] ?? a.kind}</td>
                      <td className="py-2.5 text-mp-navy/70">{a.store.name}</td>
                      <td className="py-2.5 font-mono text-xs text-mp-navy/70">{a.member.memberCode}</td>
                      <td className="py-2.5 text-xs text-mp-navy/60">{describe(a)}</td>
                      <td className="py-2.5">
                        <button
                          type="button"
                          disabled={savingId === a.id}
                          onClick={() => setReviewed(a, !a.reviewedAt)}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-bold disabled:opacity-50 ${
                            a.reviewedAt ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-800"
                          }`}
                          aria-label={a.reviewedAt ? "Volver a marcar como pendiente" : "Marcar como revisada"}
                        >
                          {a.reviewedAt ? "Revisada" : "Marcar revisada"}
                        </button>
                        {a.history.length > 0 && (
                          <ul className="mt-1.5 space-y-0.5 text-[11px] text-mp-navy/50">
                            {a.history.slice(0, 2).map((h) => (
                              <li key={`${h.action}-${h.at}`}>
                                {HISTORY_LABELS[h.action]} {h.admin.email} · {dateTime(h.at)}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-5 flex items-center justify-between text-sm text-mp-navy/60">
              <p>
                Página <span className="font-bold text-mp-navy">{data.page}</span> de {totalPages} ·{" "}
                {number.format(data.total)} alertas
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                  className="rounded-lg border border-black/10 px-3 py-1.5 text-xs font-semibold text-mp-navy disabled:opacity-40"
                >
                  Anterior
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage(page + 1)}
                  className="rounded-lg border border-black/10 px-3 py-1.5 text-xs font-semibold text-mp-navy disabled:opacity-40"
                >
                  Siguiente
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
