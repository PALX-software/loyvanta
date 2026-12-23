import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { colors, radius, spacing, tierColors, tierLabels } from "../theme";
import { Tier } from "../api/types";

interface Props {
  memberCode: string;
  name: string;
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

export default function MembershipCard({ memberCode, name, tier, memberSince }: Props) {
  const since = formatMonthYear(memberSince);
  return (
    <LinearGradient
      colors={[colors.primary, colors.primaryDark]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={styles.card}
    >
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.cardLabel}>MEMBRESÍA DIGITAL</Text>
          <Text style={styles.memberCode}>{memberCode}</Text>
        </View>
        <View style={[styles.tierPill, { backgroundColor: tierColors[tier] }]}>
          <Text style={styles.tierPillText}>{tierLabels[tier]}</Text>
        </View>
      </View>

      <View style={styles.qrWrap}>
        <QRCode value={memberCode} size={140} backgroundColor="#FFFFFF" color={colors.primary} />
      </View>

      <Text style={styles.name}>{name}</Text>
      <Text style={styles.scanHint}>Escanea para puntos</Text>
      <Text style={styles.scanSubtext}>Muestra este código en caja al pagar</Text>
      {since ? <Text style={styles.memberSince}>Socio desde {since}</Text> : null}
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.lg,
    padding: spacing.lg,
    alignItems: "center",
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    width: "100%",
    marginBottom: spacing.md,
  },
  cardLabel: { color: colors.textMuted, fontSize: 11, fontWeight: "600", letterSpacing: 1 },
  memberCode: { color: colors.textOnPrimary, fontSize: 15, fontWeight: "700", marginTop: 2 },
  tierPill: { paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: radius.full },
  tierPillText: { color: colors.primary, fontWeight: "700", fontSize: 11 },
  qrWrap: {
    backgroundColor: "#FFFFFF",
    padding: spacing.md,
    borderRadius: radius.md,
    marginVertical: spacing.md,
  },
  name: { color: colors.textOnPrimary, fontSize: 16, fontWeight: "700" },
  scanHint: { color: colors.secondary, fontSize: 13, fontWeight: "700", marginTop: spacing.sm },
  scanSubtext: { color: colors.textMuted, fontSize: 12, marginTop: 2, textAlign: "center" },
  memberSince: { color: colors.textMuted, fontSize: 11, marginTop: spacing.sm },
});
