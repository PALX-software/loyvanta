"use client";

export interface HistoryItem {
  id: string;
  amount: number;
  amountSpent: number | null;
  type: "EARN" | "REDEEM";
  description: string;
  store: string | null;
  createdAt: string;
}

/** «$185.00 MXN», o null si el movimiento no es una compra. */
export function spentLabel(item: HistoryItem) {
  return item.amountSpent == null
    ? null
    : `${item.amountSpent.toLocaleString("es-MX", { style: "currency", currency: "MXN" })} MXN`;
}

/** En un canje va primero lo que se obtuvo; en una compra, el local. */
export function activityTitle(item: HistoryItem) {
  return item.type === "REDEEM" ? item.description : item.store ?? item.description;
}

/** Segunda línea: el local del canje o el detalle de un movimiento que no es compra. */
export function activityDetail(item: HistoryItem) {
  if (item.type === "REDEEM") return item.store;
  return item.amountSpent == null && item.store ? item.description : null;
}

/** Con la hora, para distinguir varios movimientos del mismo día. */
export function movementDate(item: HistoryItem) {
  return new Date(item.createdAt).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" });
}

export function PointsAmount({ amount }: { amount: number }) {
  return (
    <span className={`shrink-0 whitespace-nowrap font-mono text-mono-md tabular-nums ${amount < 0 ? "text-lv-on-surface-variant" : "text-lv-primary"}`}>
      {amount > 0 ? "+" : ""}
      {amount.toLocaleString("es-MX")} pts
    </span>
  );
}
