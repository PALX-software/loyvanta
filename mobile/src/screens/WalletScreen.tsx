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
import { api, isNoResponse, isUnauthorized, serverMessage } from "../api/client";
import { ClaimRewardResult, HistoryItem, Reward, WalletCoupon, WalletData } from "../api/types";
import { typeLabel } from "../components/CouponCard";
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

function pts(n: number) {
  return `${n.toLocaleString("es-MX")} pts`;
}

function httpStatus(err: unknown) {
  return (err as { response?: { status?: number } }).response?.status;
}

/** Friendly Spanish message for a failed reward claim (401 and no-response are handled by the caller). */
function claimErrorMessage(err: unknown) {
  const status = httpStatus(err);
  if (status === 409) {
    // The server sends specific Spanish reasons: insufficient points, price changed, already claimed.
    return serverMessage(err) ?? "Tu saldo, el costo o la disponibilidad cambiaron. Actualizamos tu billetera.";
  }
  if (status === 404) return "Esta recompensa venció o ya no está disponible.";
  if (status === 400) return "No pudimos confirmar el costo de la recompensa. Actualizamos el catálogo; inténtalo de nuevo.";
  if (status === 403) return "Esta sesión no permite obtener recompensas. Inicia sesión como socio.";
  if (status === 429) return "Hay demasiadas solicitudes. Espera un momento y revisa tu billetera.";
  return "Ocurrió un problema al obtener la recompensa. Revisa tu billetera antes de volver a intentarlo.";
}

/** Rewards shown before "VER TODAS": the member's history comes after the catalog. */
const REWARDS_PREVIEW = 5;

export default function WalletScreen() {
  const [wallet, setWallet] = useState<WalletData | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [redeemingId, setRedeemingId] = useState<string | null>(null);
  const [rewards, setRewards] = useState<Reward[] | null>(null);
  const [rewardsError, setRewardsError] = useState(false);
  const [allRewards, setAllRewards] = useState(false);
  const [claimingId, setClaimingId] = useState<string | null>(null);

  // Focus and post-action reloads can overlap: only the latest one may write state.
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    // The catalog is optional: if it fails, the wallet still renders with a retry for rewards.
    const rewardsReq = api.get<Reward[]>("/wallet/rewards").then(
      (res) => res.data,
      () => null
    );
    try {
      setError(null);
      const [walletRes, historyRes, rewardsData] = await Promise.all([
        api.get<WalletData>("/wallet"),
        api.get<HistoryItem[]>("/wallet/history"),
        rewardsReq,
      ]);
      if (seq !== loadSeq.current) return;
      setWallet(walletRes.data);
      setHistory(historyRes.data.slice(0, 5));
      setRewards(rewardsData);
      setRewardsError(rewardsData === null);
    } catch {
      if (seq !== loadSeq.current) return;
      setError("No se pudo cargar tu billetera. Verifica tu conexión.");
    } finally {
      if (seq === loadSeq.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Ref-based guard shared by redeem and claim: React state updates are async, so a fast
  // double tap could otherwise open two confirmations or send two requests.
  const actionInFlight = useRef(false);

  // One reload at a time from the catalog's retry link.
  const retrying = useRef(false);
  async function retryLoad() {
    if (retrying.current) return;
    retrying.current = true;
    try {
      await load();
    } finally {
      retrying.current = false;
    }
  }

  async function handleRedeem(coupon: WalletCoupon) {
    if (actionInFlight.current) return;
    actionInFlight.current = true;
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
      actionInFlight.current = false;
    }
  }

  async function handleClaim(reward: Reward, balance: number) {
    if (actionInFlight.current || balance < reward.pointsCost) return;
    actionInFlight.current = true;
    try {
      const cost = pts(reward.pointsCost);
      const confirmed = await confirmAsync({
        title: `¿Obtener "${reward.title}"?`,
        message: `Se descontarán ${cost} de tu saldo y tu nivel puede cambiar. El cupón se guardará en tu billetera para usarlo después.`,
        confirmText: `Confirmar por ${cost}`,
      });
      if (!confirmed) return;

      setClaimingId(reward.id);
      try {
        // pointsCost confirms the price the member saw; the server rejects it with 409 if it changed.
        // Identity comes only from the session token added by the API client.
        const { data } = await api.post<ClaimRewardResult>(
          `/wallet/rewards/${encodeURIComponent(reward.id)}/claim`,
          { pointsCost: reward.pointsCost }
        );
        notify(
          "Recompensa obtenida",
          `Guardamos "${reward.title}" en tus cupones activos. Tu saldo es de ${pts(data.points)}.`
        );
      } catch (err) {
        if (isUnauthorized(err)) return; // Session expired: the interceptor already returns to login.
        if (isNoResponse(err)) {
          notify(
            "No pudimos confirmar la recompensa",
            "Revisa tu conexión. Actualizamos tu billetera: si el cupón aparece en tus cupones activos, sí se obtuvo y se descontaron los puntos."
          );
        } else {
          notify("No se pudo obtener la recompensa", claimErrorMessage(err));
        }
      }
      // Refresh balance, coupons and catalog after success, failure or an uncertain result.
      await load();
    } finally {
      setClaimingId(null);
      actionInFlight.current = false;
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

  const busy = redeemingId !== null || claimingId !== null;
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

      {wallet.nextTier ? (
        <Text style={styles.nextTierText}>
          Te faltan {wallet.pointsToNext.toLocaleString("es-MX")} pts para nivel {wallet.nextTier}
        </Text>
      ) : null}

      <MembershipCard
        memberCode={wallet.memberCode}
        name={wallet.name}
        tier={wallet.tier}
        memberSince={wallet.memberSince}
      />

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Cupones activos</Text>
        <Text style={styles.sectionLink}>VER TODOS</Text>
      </View>
      {coupons.length === 0 && <Text style={styles.emptyText}>No tienes cupones activos por ahora.</Text>}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
        {coupons.map((c) => (
          <View key={c.id} style={styles.couponCard}>
            <Text style={styles.couponTag}>{(c.store ?? typeLabel[c.type]).toUpperCase()}</Text>
            <Text style={styles.couponValue}>{c.value}</Text>
            <Text style={styles.couponTitle}>{c.title}</Text>
            <Text style={styles.couponExpiry}>Expira {daysUntil(c.expiresAt)}</Text>
            <Pressable
              style={styles.couponButton}
              onPress={() => handleRedeem(c)}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={`Canjear ${c.title}`}
            >
              <Text style={styles.couponButtonText}>{redeemingId === c.id ? "..." : "CANJEAR"}</Text>
            </Pressable>
          </View>
        ))}
      </ScrollView>

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Recompensas con puntos</Text>
        {rewards !== null && rewards.length > REWARDS_PREVIEW && (
          <Pressable
            onPress={() => setAllRewards((all) => !all)}
            accessibilityRole="button"
            accessibilityLabel={allRewards ? "Ver menos recompensas" : `Ver todas las recompensas (${rewards.length})`}
          >
            <Text style={styles.sectionLink}>{allRewards ? "VER MENOS" : `VER TODAS (${rewards.length})`}</Text>
          </Pressable>
        )}
      </View>
      {rewards === null ? (
        rewardsError ? (
          <View style={styles.rewardsNotice}>
            <Text style={styles.emptyText}>No pudimos cargar las recompensas.</Text>
            <Pressable onPress={retryLoad} accessibilityRole="button" accessibilityLabel="Reintentar cargar recompensas">
              <Text style={styles.sectionLink}>REINTENTAR</Text>
            </Pressable>
          </View>
        ) : (
          <ActivityIndicator color={colors.primary} />
        )
      ) : rewards.length === 0 ? (
        <Text style={styles.emptyText}>No hay nuevas recompensas por ahora.</Text>
      ) : (
        (allRewards ? rewards : rewards.slice(0, REWARDS_PREVIEW)).map((r) => {
          const affordable = wallet.points >= r.pointsCost;
          const missing = r.pointsCost - wallet.points;
          return (
            <View key={r.id} style={styles.rewardCard}>
              <View style={styles.rewardHeader}>
                <Text style={styles.rewardStore}>{(r.store ?? "Loyvanta").toUpperCase()}</Text>
                <Text style={styles.rewardCost}>{pts(r.pointsCost)}</Text>
              </View>
              <Text style={styles.rewardTitle}>{r.title}</Text>
              {!!r.description && <Text style={styles.rewardDescription}>{r.description}</Text>}
              <Text style={styles.rewardExpiry}>Vence {daysUntil(r.expiresAt)}</Text>
              {affordable ? (
                <Pressable
                  style={[styles.rewardButton, busy && styles.rewardButtonDisabled]}
                  onPress={() => handleClaim(r, wallet.points)}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={`Obtener ${r.title} por ${pts(r.pointsCost)}`}
                >
                  <Text style={styles.rewardButtonText}>
                    {claimingId === r.id ? "Procesando…" : `OBTENER POR ${pts(r.pointsCost).toUpperCase()}`}
                  </Text>
                </Pressable>
              ) : (
                <View style={styles.rewardLocked} accessible accessibilityRole="text" accessibilityLabel={`Te faltan ${pts(missing)} para ${r.title}`}>
                  <Text style={styles.rewardLockedText}>Te faltan {pts(missing)}</Text>
                </View>
              )}
            </View>
          );
        })
      )}

      {perks.length > 0 && (
        <>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Accesos rápidos</Text>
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
        <Text style={styles.sectionTitle}>Actividad reciente</Text>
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
  rewardsNotice: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  rewardCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  rewardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  rewardStore: { ...typography.label, color: colors.textSecondary, letterSpacing: 0.5, flexShrink: 1 },
  rewardCost: { ...typography.label, color: colors.secondaryDark },
  rewardTitle: { fontWeight: "700", fontSize: 15, color: colors.textPrimary, marginTop: spacing.xs },
  rewardDescription: { ...typography.caption, color: colors.textSecondary, marginTop: 2 },
  rewardExpiry: { fontSize: 11, color: colors.textMuted, marginTop: spacing.xs },
  rewardButton: {
    marginTop: spacing.sm,
    backgroundColor: colors.primary,
    borderRadius: radius.sm,
    paddingVertical: 10,
    alignItems: "center",
  },
  rewardButtonDisabled: { opacity: 0.6 },
  rewardButtonText: { color: colors.textOnPrimary, fontWeight: "800", fontSize: 12 },
  rewardLocked: {
    marginTop: spacing.sm,
    backgroundColor: colors.background,
    borderRadius: radius.sm,
    paddingVertical: 10,
    alignItems: "center",
  },
  rewardLockedText: { color: colors.textSecondary, fontWeight: "700", fontSize: 12 },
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
