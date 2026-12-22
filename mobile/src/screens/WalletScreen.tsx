import React, { useCallback, useRef, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { api, isNoResponse, isUnauthorized } from "../api/client";
import { HistoryItem, WalletCoupon, WalletData } from "../api/types";
import MembershipCard from "../components/MembershipCard";
import { confirmAsync, notify } from "../lib/dialogs";
import { colors, radius, spacing, typography } from "../theme";

function daysUntil(iso: string) {
  const diff = new Date(iso).getTime() - Date.now();
  const days = Math.ceil(diff / (1000 * 60 * 60 * 24));
  if (days <= 0) return "hoy";
  if (days === 1) return "en 1 día";
  if (days <= 6) return `en ${days} días`;
  return new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
}

export default function WalletScreen() {
  const [wallet, setWallet] = useState<WalletData | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [redeemingId, setRedeemingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [walletRes, historyRes] = await Promise.all([
        api.get<WalletData>("/wallet"),
        api.get<HistoryItem[]>("/wallet/history"),
      ]);
      setWallet(walletRes.data);
      setHistory(historyRes.data.slice(0, 5));
    } catch {
      setError("No se pudo cargar tu billetera. Verifica tu conexión.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Ref-based guard: React state updates are async, so a fast double tap could otherwise
  // open two confirmations or send two redeem requests.
  const redeemInFlight = useRef(false);

  async function handleRedeem(coupon: WalletCoupon) {
    if (redeemInFlight.current) return;
    redeemInFlight.current = true;
    try {
      const confirmed = await confirmAsync({
        title: `¿Canjear "${coupon.title}"?`,
        message:
          "Hazlo frente al personal de caja: muestra esto en caja al confirmar. El canje no se puede deshacer y el cupón dejará de estar disponible.",
        confirmText: "Canjear ahora",
      });
      if (!confirmed) return;

      setRedeemingId(coupon.id);
      try {
        await api.post(`/coupons/${coupon.id}/redeem`);
        const time = new Date().toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });
        notify("Cupón canjeado", `${coupon.title} (${coupon.value}) · ${time} · Muestra este mensaje en caja.`);
      } catch (err) {
        if (isUnauthorized(err)) return; // Session expired: the interceptor already returns to login.
        if (isNoResponse(err)) {
          notify(
            "No pudimos confirmar el canje",
            "Revisa tu conexión. Actualizamos tu billetera: si el cupón ya no aparece, sí se canjeó."
          );
        } else {
          const status = (err as { response?: { status?: number } }).response?.status;
          notify(
            "No se pudo canjear",
            status === 400 || status === 404
              ? "Este cupón ya fue canjeado o venció."
              : "Ocurrió un problema al canjear el cupón. Intenta de nuevo en un momento."
          );
        }
      }
      // Refresh after success, failure or an uncertain result so the list reflects the server.
      await load();
    } finally {
      setRedeemingId(null);
      redeemInFlight.current = false;
    }
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.primary} size="large" />
      </View>
    );
  }

  if (error || !wallet) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>{error ?? "Sin datos"}</Text>
        <Pressable style={styles.retryButton} onPress={load}>
          <Text style={styles.retryText}>Reintentar</Text>
        </Pressable>
      </View>
    );
  }

  const perks = wallet.activeCoupons.filter((c) => c.type === "PERK" && !c.store);
  const coupons = wallet.activeCoupons.filter((c) => !(c.type === "PERK" && !c.store));

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
    >
      <Text style={styles.sectionLabel}>TOTAL DE PUNTOS</Text>
      <View style={styles.pointsRow}>
        <Text style={styles.points}>{wallet.points.toLocaleString("es-MX")}</Text>
      </View>

      {wallet.expiringPoints ? (
        <View style={styles.expiryBadge}>
          <Text style={styles.expiryBadgeText}>
            ⏱ {wallet.expiringPoints.toLocaleString("es-MX")} VENCEN EN {wallet.expiringInDays} DÍAS
          </Text>
        </View>
      ) : wallet.nextTier ? (
        <Text style={styles.nextTierText}>
          Te faltan {wallet.pointsToNext.toLocaleString("es-MX")} pts para nivel {wallet.nextTier}
        </Text>
      ) : null}

      <MembershipCard
        memberCode={wallet.memberCode}
        name={wallet.name}
        tier={wallet.tier}
        validUntil={wallet.validUntil}
      />

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Cupones Activos</Text>
        <Text style={styles.sectionLink}>VER TODOS</Text>
      </View>
      {coupons.length === 0 && <Text style={styles.emptyText}>No tienes cupones activos por ahora.</Text>}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
        {coupons.map((c) => (
          <View key={c.id} style={styles.couponCard}>
            <Text style={styles.couponTag}>{(c.store ?? c.type).toUpperCase()}</Text>
            <Text style={styles.couponValue}>{c.value}</Text>
            <Text style={styles.couponTitle}>{c.title}</Text>
            <Text style={styles.couponExpiry}>Expira {daysUntil(c.expiresAt)}</Text>
            <Pressable
              style={styles.couponButton}
              onPress={() => handleRedeem(c)}
              disabled={redeemingId !== null}
              accessibilityRole="button"
              accessibilityLabel={`Canjear ${c.title}`}
            >
              <Text style={styles.couponButtonText}>{redeemingId === c.id ? "..." : "CANJEAR"}</Text>
            </Pressable>
          </View>
        ))}
      </ScrollView>

      {perks.length > 0 && (
        <>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Accesos Rápidos</Text>
          </View>
          <View style={styles.perksRow}>
            {perks.map((p) => (
              <View key={p.id} style={styles.perkCard}>
                <Text style={styles.perkTitle}>{p.title}</Text>
                <Text style={styles.perkDescription}>{p.description}</Text>
              </View>
            ))}
          </View>
        </>
      )}

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Actividad Reciente</Text>
      </View>
      {history.map((h) => (
        <View key={h.id} style={styles.historyRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.historyName}>{h.store ?? h.description}</Text>
            <Text style={styles.historyDate}>
              {new Date(h.createdAt).toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric" })}
            </Text>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <Text style={[styles.historyAmount, h.amount < 0 ? styles.negative : styles.positive]}>
              {h.amount > 0 ? "+" : ""}
              {h.amount} pts
            </Text>
            {h.amountSpent != null && <Text style={styles.historySpent}>${h.amountSpent.toFixed(2)}</Text>}
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.md, paddingBottom: spacing.xl },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background, padding: spacing.lg },
  errorText: { color: colors.textSecondary, textAlign: "center", marginBottom: spacing.md },
  retryButton: { backgroundColor: colors.primary, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderRadius: radius.sm },
  retryText: { color: colors.textOnPrimary, fontWeight: "700" },
  sectionLabel: { ...typography.label, color: colors.textSecondary, letterSpacing: 1 },
  pointsRow: { marginTop: 4, marginBottom: spacing.sm },
  points: { ...typography.display, color: colors.textPrimary },
  expiryBadge: {
    alignSelf: "flex-start",
    backgroundColor: colors.secondary,
    borderRadius: radius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    marginBottom: spacing.md,
  },
  expiryBadgeText: { fontSize: 11, fontWeight: "800", color: colors.primary },
  nextTierText: { color: colors.secondaryDark, fontSize: 12, fontWeight: "600", marginBottom: spacing.md },
  sectionHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: spacing.lg, marginBottom: spacing.sm },
  sectionTitle: { ...typography.h2, color: colors.textPrimary },
  sectionLink: { fontSize: 11, fontWeight: "700", color: colors.tertiary },
  emptyText: { color: colors.textMuted, fontSize: 13 },
  couponCard: {
    width: 220,
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  couponTag: { color: colors.textMuted, fontSize: 10, fontWeight: "700", letterSpacing: 0.5 },
  couponValue: { color: colors.textOnPrimary, fontSize: 26, fontWeight: "800", marginTop: 4 },
  couponTitle: { color: colors.textOnPrimary, fontSize: 13, fontWeight: "600", marginTop: 2 },
  couponExpiry: { color: colors.secondary, fontSize: 11, fontWeight: "700", marginTop: spacing.sm },
  couponButton: {
    marginTop: spacing.sm,
    backgroundColor: colors.textOnPrimary,
    borderRadius: radius.sm,
    paddingVertical: 8,
    alignItems: "center",
  },
  couponButtonText: { color: colors.primary, fontWeight: "800", fontSize: 12 },
  perksRow: { flexDirection: "row", gap: spacing.sm },
  perkCard: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  perkTitle: { fontWeight: "700", fontSize: 13, color: colors.textPrimary },
  perkDescription: { fontSize: 11, color: colors.textSecondary, marginTop: 2 },
  historyRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  historyName: { fontWeight: "700", fontSize: 13, color: colors.textPrimary },
  historyDate: { fontSize: 11, color: colors.textSecondary, marginTop: 2 },
  historyAmount: { fontWeight: "700", fontSize: 13 },
  historySpent: { fontSize: 11, color: colors.textMuted, marginTop: 1 },
  positive: { color: colors.success },
  negative: { color: colors.danger },
});
