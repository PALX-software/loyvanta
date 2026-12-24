"use client";

import { useState } from "react";
import PageHeader from "../../../components/portal/PageHeader";
import { amberPill, card, filterButton, greenPill, outlineButton, page as pageLayout, tableHead } from "../../../components/portal/styles";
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
  STORE_DAILY_MXN: "Límite diario de compras en un local",
  PLAZA_DAILY_MXN: "Límite diario de compras en la plaza",
  // Alertas anteriores, cuando el límite se medía en puntos.
  STORE_DAILY_POINTS: "Límite diario de puntos en un local",
  PLAZA_DAILY_POINTS: "Límite diario de puntos en la plaza",
  STORE_DAILY_PURCHASES: "Máximo de compras diarias en un local",
  BURST: "Compras repetidas en poco tiempo",
  LARGE_TICKET: "Ticket de monto alto",
  MEMBER_DAILY_TOTAL: "Total alto de un socio en un local",
  STORE_DAILY_TOTAL: "Total alto de un local en el día",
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
    case "MEMBER_DAILY_TOTAL":
      return `$${pesos.format(d.spentTodayMxn)} MXN en ${number.format(d.purchasesToday)} compras del mismo socio en el día (aviso a partir de $${pesos.format(d.thresholdMxn)}).`;
    case "STORE_DAILY_TOTAL":
      return `El local registró $${pesos.format(d.spentTodayMxn)} MXN en ${number.format(d.purchasesToday)} compras en el día, sumando a todos sus socios (aviso a partir de $${pesos.format(d.thresholdMxn)}). El socio indicado es el de la compra que generó el aviso.`;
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
    <div className={pageLayout}>
      <PageHeader
        title="Alertas de actividad"
        description="Compras que alcanzaron un límite diario, registros repetidos en poco tiempo, tickets de monto alto o totales altos en el día. Revisa cada caso con el locatario antes de marcarlo como revisado."
      />

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtrar alertas">
        {STATUSES.map((s) => (
          <button key={s.key} type="button" onClick={() => changeStatus(s.key)} aria-pressed={status === s.key} className={filterButton(status === s.key)}>
            {s.label}
            {s.key === "open" && data ? ` (${number.format(data.open)})` : ""}
          </button>
        ))}
      </div>

      {actionError && <p role="alert" className="text-body-md text-lv-error">{actionError}</p>}

      <div className={`overflow-hidden ${card}`}>
        {!data ? (
          <div className="p-6"><LoadingState resource={resource} label="las alertas" /></div>
        ) : data.items.length === 0 ? (
          <p className="p-6 text-body-md text-lv-on-surface-variant">
            {status === "open" ? "No hay alertas pendientes de revisar." : "No hay alertas en esta vista."}
          </p>
        ) : (
          <>
            {/* En pantallas angostas cada alerta se ve como una ficha; los roles conservan la tabla para lectores de pantalla. */}
            <table role="table" className="block w-full text-left text-body-md xl:table">
              <thead role="rowgroup" className={`sr-only xl:not-sr-only xl:table-header-group ${tableHead}`}>
                <tr role="row">
                  <th role="columnheader" scope="col" className="px-6 py-3">Fecha</th>
                  <th role="columnheader" scope="col" className="px-4 py-3">Tipo</th>
                  <th role="columnheader" scope="col" className="px-4 py-3">Tienda</th>
                  <th role="columnheader" scope="col" className="px-4 py-3">Socio</th>
                  <th role="columnheader" scope="col" className="px-4 py-3">Detalle</th>
                  <th role="columnheader" scope="col" className="px-6 py-3">Estatus</th>
                </tr>
              </thead>
              <tbody role="rowgroup" className="block divide-y divide-lv-outline-variant xl:table-row-group">
                {data.items.map((a) => (
                  <tr key={a.id} role="row" className="flex flex-col gap-1 p-4 align-top sm:p-6 xl:table-row xl:p-0">
                    <td role="cell" className="whitespace-nowrap text-lv-on-surface-variant xl:px-6 xl:py-4">{dateTime(a.createdAt)}</td>
                    <td role="cell" className="text-title-sm text-lv-on-surface xl:px-4 xl:py-4">{KIND_LABELS[a.kind] ?? a.kind}</td>
                    <td role="cell" className="xl:px-4 xl:py-4">{a.store.name}</td>
                    <td role="cell" className="whitespace-nowrap font-mono text-mono-md xl:px-4 xl:py-4">{a.member.memberCode}</td>
                    <td role="cell" className="text-lv-on-surface-variant xl:px-4 xl:py-4">{describe(a)}</td>
                    <td role="cell" className="pt-2 xl:px-6 xl:py-4">
                      <div className="flex flex-wrap items-center gap-3 xl:flex-col xl:items-start">
                        <span className={a.reviewedAt ? greenPill : amberPill}>{a.reviewedAt ? "Revisada" : "Pendiente"}</span>
                        <button type="button" disabled={savingId === a.id} onClick={() => setReviewed(a, !a.reviewedAt)} aria-label={`${a.reviewedAt ? "Marcar pendiente" : "Marcar revisada"}: ${KIND_LABELS[a.kind] ?? a.kind}, ${a.store.name}`} className={`whitespace-nowrap ${outlineButton}`}>
                          {a.reviewedAt ? "Marcar pendiente" : "Marcar revisada"}
                        </button>
                      </div>
                      {a.history.length > 0 && (
                        <ul className="mt-2 flex flex-col gap-1 text-body-sm text-lv-on-surface-variant">
                          {a.history.slice(0, 2).map((h) => (
                            <li key={`${h.action}-${h.at}`} className="wrap-anywhere">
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

            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-lv-outline-variant bg-lv-surface-container-low px-4 py-3 text-body-md text-lv-on-surface-variant sm:px-6">
              <p>
                Página <span className="text-lv-on-surface">{data.page}</span> de {totalPages} ·{" "}
                {number.format(data.total)} alertas
              </p>
              <div className="flex gap-2">
                <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className={outlineButton}>Anterior</button>
                <button type="button" disabled={page >= totalPages} onClick={() => setPage(page + 1)} className={outlineButton}>Siguiente</button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
