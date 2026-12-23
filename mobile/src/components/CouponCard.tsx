import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors, radius, spacing } from "../theme";
import { CouponType } from "../api/types";

interface Props {
  title: string;
  description: string;
  type: CouponType;
  value: string;
  store?: string | null;
  expiresLabel: string;
  onRedeem?: () => void;
  redeemDisabled?: boolean;
}

export const typeLabel: Record<CouponType, string> = {
  DISCOUNT: "Descuento",
  CASHBACK: "Bonificación",
  PERK: "Beneficio",
};

export default function CouponCard({
  title,
  description,
  type,
  value,
  store,
  expiresLabel,
  onRedeem,
  redeemDisabled,
}: Props) {
  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <View style={styles.iconCircle}>
          <Text style={styles.iconText}>{value.charAt(0)}</Text>
        </View>
        <View style={styles.info}>
          <View style={styles.titleRow}>
            <Text style={styles.title}>{title}</Text>
            <View style={styles.typeTag}>
              <Text style={styles.typeTagText}>{typeLabel[type]}</Text>
            </View>
          </View>
          <Text style={styles.description}>
            {store ? `${store} · ` : ""}
            {description}
          </Text>
          <Text style={styles.expires}>Expira {expiresLabel}</Text>
        </View>
      </View>
      {onRedeem && (
        <Pressable
          style={[styles.redeemButton, redeemDisabled && styles.redeemDisabled]}
          onPress={onRedeem}
          disabled={redeemDisabled}
        >
          <Text style={styles.redeemText}>{redeemDisabled ? "Canjeado" : "Canjear beneficio"}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  row: { flexDirection: "row" },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.primaryLight,
    alignItems: "center",
    justifyContent: "center",
    marginRight: spacing.sm,
  },
  iconText: { color: colors.secondary, fontWeight: "700", fontSize: 16 },
  info: { flex: 1 },
  titleRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { fontWeight: "700", fontSize: 14, color: colors.textPrimary, flexShrink: 1 },
  typeTag: { backgroundColor: colors.background, paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.full },
  typeTagText: { fontSize: 10, fontWeight: "700", color: colors.textSecondary },
  description: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  expires: { fontSize: 11, color: colors.danger, marginTop: 4, fontWeight: "600" },
  redeemButton: {
    marginTop: spacing.sm,
    backgroundColor: colors.primary,
    paddingVertical: 8,
    borderRadius: radius.sm,
    alignItems: "center",
  },
  redeemDisabled: { backgroundColor: colors.border },
  redeemText: { color: colors.textOnPrimary, fontWeight: "700", fontSize: 12 },
});
