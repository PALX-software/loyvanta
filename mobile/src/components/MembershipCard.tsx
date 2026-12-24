import React from "react";
import { StyleSheet, Text, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { Tier } from "../api/types";
import { colors, radius, spacing, text, tierLabels } from "../theme";
import { Pill } from "./ui";

interface Props {
  memberCode: string;
  tier: Tier;
  // La membresía no vence: se muestra desde cuándo es socio.
  memberSince?: string | null;
}

function formatMonthYear(iso: string | null | undefined) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  // «marzo de 2025»: en español el mes va en minúscula.
  return date.toLocaleDateString("es-MX", { month: "long", year: "numeric" });
}

export default function MembershipCard({ memberCode, tier, memberSince }: Props) {
  const since = formatMonthYear(memberSince);
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Pill label={tierLabels[tier] ?? tier} />
        {since ? <Text style={styles.muted}>Socio desde {since}</Text> : null}
      </View>
      <View style={styles.qr} accessible accessibilityRole="image" accessibilityLabel={`Código QR de socio ${memberCode}`}>
        <QRCode value={memberCode} size={168} backgroundColor="#FFFFFF" color="#000000" />
      </View>
      <Text style={styles.code} selectable>{memberCode}</Text>
      <Text style={[styles.muted, styles.centered]}>Muestra este código en caja al pagar</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.primary, borderRadius: radius.lg, padding: spacing.lg, alignItems: "center", gap: spacing.sm },
  header: { width: "100%", flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, marginBottom: spacing.sm },
  muted: { ...text.bodyMd, color: colors.onPrimaryContainer },
  centered: { textAlign: "center" },
  qr: { backgroundColor: "#FFFFFF", padding: spacing.md, borderRadius: radius.lg },
  code: { ...text.monoMd, fontSize: 18, lineHeight: 24, color: colors.onPrimary, marginTop: spacing.sm },
});
