import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { HistoryItem } from "../api/types";
import { pts } from "../lib/format";
import { colors, spacing, text } from "../theme";
import { Card } from "./ui";

/* Mismas reglas que web/app/miembro/dashboard/activity.tsx. */

/** En un canje va primero lo que se obtuvo; en una compra, el local. */
function movementTitle(h: HistoryItem) {
  return h.type === "REDEEM" ? h.description : h.store ?? h.description;
}

/** Segunda línea: el monto de la compra, el local del canje o el detalle, y la fecha con hora. */
function movementDetail(h: HistoryItem) {
  const detail =
    h.amountSpent != null
      ? `Compra de ${h.amountSpent.toLocaleString("es-MX", { style: "currency", currency: "MXN" })} MXN`
      : h.type === "REDEEM"
        ? h.store
        : h.store
          ? h.description
          : null;
  const date = new Date(h.createdAt).toLocaleString("es-MX", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
  return [detail, date].filter(Boolean).join(" · ");
}

export default function MovementList({ items }: { items: HistoryItem[] }) {
  return (
    <Card style={styles.card}>
      {items.map((h, i) => (
        <View key={h.id} style={[styles.row, i > 0 && styles.divider]}>
          <View style={styles.info}>
            <Text style={styles.title}>{movementTitle(h)}</Text>
            <Text style={styles.detail}>{movementDetail(h)}</Text>
          </View>
          <Text style={[styles.amount, h.amount < 0 && styles.negative]}>
            {h.amount > 0 ? "+" : ""}
            {pts(h.amount)}
          </Text>
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { paddingVertical: 0 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md },
  divider: { borderTopWidth: 1, borderTopColor: colors.outlineVariant },
  info: { flex: 1, gap: 2 },
  title: { ...text.titleSm, color: colors.onSurface },
  detail: { ...text.bodySm, color: colors.onSurfaceVariant },
  amount: { ...text.monoMd, color: colors.primary },
  negative: { color: colors.onSurfaceVariant },
});
