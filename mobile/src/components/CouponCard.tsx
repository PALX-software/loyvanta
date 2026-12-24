import React from "react";
import { StyleSheet, Text } from "react-native";
import { CouponType, WalletCoupon } from "../api/types";
import { longDate } from "../lib/format";
import { colors, spacing, text } from "../theme";
import { Button, Card, Pill } from "./ui";

const typeLabel: Record<CouponType, string> = {
  DISCOUNT: "Descuento",
  CASHBACK: "Bonificación",
  PERK: "Beneficio",
};

interface Props {
  coupon: WalletCoupon;
  onUse: () => void;
  using: boolean;
  disabled: boolean;
}

/** Cupón guardado en la billetera, listo para usarse en caja. */
export default function CouponCard({ coupon, onUse, using, disabled }: Props) {
  return (
    <Card style={styles.card}>
      <Pill label={coupon.value || typeLabel[coupon.type]} />
      <Text style={styles.title}>{coupon.title}</Text>
      {coupon.description ? <Text style={styles.description}>{coupon.description}</Text> : null}
      <Text style={styles.meta}>
        {coupon.store ?? "Toda la plaza"} · Vence el {longDate(coupon.expiresAt)}
      </Text>
      <Button label="Usar cupón" accessibilityLabel={`Usar cupón ${coupon.title}`} onPress={onUse} loading={using} disabled={disabled} style={styles.button} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.xs },
  title: { ...text.titleMd, color: colors.onSurface, marginTop: spacing.xs },
  description: { ...text.bodyMd, color: colors.onSurfaceVariant },
  meta: { ...text.bodySm, color: colors.onSurfaceVariant },
  button: { marginTop: spacing.sm },
});
