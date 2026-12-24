import React, { useCallback, useEffect, useRef, useState } from "react";
import { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import { useFocusEffect } from "@react-navigation/native";
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { api, isNoResponse, isUnauthorized, serverMessage } from "../api/client";
import { ClaimRewardResult, HistoryItem, Reward, WalletCoupon, WalletData } from "../api/types";
import CouponCard from "../components/CouponCard";
import MembershipCard from "../components/MembershipCard";
import MovementList from "../components/MovementList";
import RewardCard from "../components/RewardCard";
import { Card, EmptyText, PageHeader, ScreenState, SectionError, SectionHeader, TextLink } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { confirmAsync, notify } from "../lib/dialogs";
import { pts } from "../lib/format";
import { TabParamList } from "../navigation/types";
import { colors, spacing, text, tierName } from "../theme";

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

/** Rewards shown before "Ver todas": the member's history comes after the catalog. */
const REWARDS_PREVIEW = 5;

export default function WalletScreen({ navigation, route }: BottomTabScreenProps<TabParamList, "Billetera">) {
  const { user } = useAuth();
  const [wallet, setWallet] = useState<WalletData | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [redeemingId, setRedeemingId] = useState<string | null>(null);
  const [rewards, setRewards] = useState<Reward[] | null>(null);
  const [rewardsError, setRewardsError] = useState(false);
  const [allRewards, setAllRewards] = useState(false);
  const [claimingId, setClaimingId] = useState<string | null>(null);

  // Focus and post-action reloads can overlap: only the latest one may write state.
  const loadSeq = useRef(0);

  const scrollRef = useRef<ScrollView>(null);
  const [rewardsY, setRewardsY] = useState<number | null>(null);
  const section = route.params?.section;

  // Desde Inicio se llega a las recompensas, que quedan debajo de los cupones.
  useEffect(() => {
    if (section !== "recompensas" || rewardsY === null || !scrollRef.current) return;
    scrollRef.current.scrollTo({ y: rewardsY, animated: true });
    navigation.setParams({ section: undefined });
  }, [section, rewardsY, navigation]);

  // A request got no answer: until a reload succeeds, the data on screen may be wrong.
  const uncertain = useRef(false);

  /** "superseded": otra recarga más nueva escribirá el resultado. */
  const load = useCallback(async (): Promise<"ok" | "failed" | "superseded"> => {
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
      if (seq !== loadSeq.current) return "superseded";
      uncertain.current = false;
      setWallet(walletRes.data);
      setHistory(historyRes.data.slice(0, 5));
      setRewards(rewardsData);
      setRewardsError(rewardsData === null);
      return "ok";
    } catch {
      if (seq !== loadSeq.current) return "superseded";
      setError("No se pudo cargar tu billetera. Verifica tu conexión.");
      if (uncertain.current) {
        setWallet(null);
        setRewardsY(null);
      }
      return "failed";
    } finally {
      if (seq === loadSeq.current) {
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

  /**
   * After a request with no answer the list on screen may be wrong. Reloads before telling the
   * member what to look at; if that fails too, hides the old data behind the retry screen.
   */
  async function reloadUncertain() {
    uncertain.current = true;
    return (await load()) === "ok" ? "Actualizamos tu billetera" : "Cuando tengas conexión, actualiza tu billetera";
  }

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
        title: `¿Usar "${coupon.title}"?`,
        message:
          "Confirma solo cuando estés en caja. Al continuar, el cupón quedará usado y no podrás volver a utilizarlo.",
        confirmText: "Confirmar uso",
      });
      if (!confirmed) return;

      setRedeemingId(coupon.id);
      try {
        await api.post(`/coupons/${coupon.id}/redeem`);
        const time = new Date().toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });
        notify("Cupón utilizado", `${coupon.title} (${coupon.value}) · ${time} · Muestra este mensaje en caja.`);
      } catch (err) {
        if (isUnauthorized(err)) return; // Session expired: the interceptor already returns to login.
        if (isNoResponse(err)) {
          const updated = await reloadUncertain();
          notify(
            "No pudimos confirmar el uso del cupón",
            `${updated}: si el cupón ya no aparece, sí se usó.`
          );
          return;
        } else {
          const status = (err as { response?: { status?: number } }).response?.status;
          notify(
            "No se pudo usar el cupón",
            status === 400 || status === 404
              ? "Este cupón ya se usó o venció."
              : "Ocurrió un problema al usar el cupón. Intenta de nuevo en un momento."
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
        title: `¿Obtener "${reward.title}"${reward.value ? ` (${reward.value})` : ""}?`,
        message: `Se descontarán ${cost} de tu saldo y tu nivel puede bajar. El cupón se guardará en tu billetera para usarlo después.`,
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
          const updated = await reloadUncertain();
          notify(
            "No pudimos confirmar la recompensa",
            `${updated}: si el cupón aparece en tus cupones activos, sí se obtuvo y se descontaron los puntos.`
          );
          return;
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

  if (!wallet) {
    return <ScreenState error={error} onRetry={retryLoad} />;
  }

  const busy = redeemingId !== null || claimingId !== null;

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} tintColor={colors.primary} />}
    >
      <PageHeader title="Billetera" subtitle={user?.plaza?.name} />

      {error ? <SectionError message="No pudimos actualizar tu billetera. Ves los últimos datos." onRetry={retryLoad} /> : null}

      <MembershipCard memberCode={wallet.memberCode} tier={wallet.tier} memberSince={wallet.memberSince} />

      <Card style={styles.balance}>
        <Text style={styles.balanceLabel}>Total de puntos</Text>
        <Text style={styles.points}>{pts(wallet.points)}</Text>
        {wallet.nextTier ? (
          <Text style={styles.nextTier}>Te faltan {pts(wallet.pointsToNext)} para el nivel {tierName(wallet.nextTier)}</Text>
        ) : null}
      </Card>

      <View style={styles.section}>
        <SectionHeader title="Cupones activos" />
        {wallet.activeCoupons.length === 0 ? <EmptyText>No tienes cupones activos por ahora.</EmptyText> : null}
        {wallet.activeCoupons.map((c) => (
          <CouponCard key={c.id} coupon={c} onUse={() => handleRedeem(c)} using={redeemingId === c.id} disabled={busy} />
        ))}
      </View>

      <View style={styles.section} onLayout={(e) => setRewardsY(e.nativeEvent.layout.y)}>
        <SectionHeader
          title="Recompensas con puntos"
          action={
            rewards !== null && rewards.length > REWARDS_PREVIEW ? (
              <TextLink
                label={allRewards ? "Ver menos" : `Ver todas (${rewards.length})`}
                accessibilityLabel={allRewards ? "Ver menos recompensas" : `Ver todas las recompensas (${rewards.length})`}
                onPress={() => setAllRewards((all) => !all)}
              />
            ) : null
          }
        />
        {rewards === null ? (
          rewardsError ? (
            <SectionError message="No pudimos cargar las recompensas." onRetry={retryLoad} />
          ) : (
            <ActivityIndicator accessible color={colors.primary} accessibilityLabel="Cargando las recompensas" />
          )
        ) : rewards.length === 0 ? (
          <EmptyText>No hay nuevas recompensas por ahora.</EmptyText>
        ) : (
          (allRewards ? rewards : rewards.slice(0, REWARDS_PREVIEW)).map((r) => (
            <RewardCard
              key={r.id}
              reward={r}
              points={wallet.points}
              onClaim={() => handleClaim(r, wallet.points)}
              claiming={claimingId === r.id}
              disabled={busy}
            />
          ))
        )}
      </View>

      <View style={styles.section}>
        <SectionHeader title="Actividad reciente" />
        {history.length === 0 ? <EmptyText>Todavía no tienes movimientos.</EmptyText> : <MovementList items={history} />}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { width: "100%", maxWidth: 640, alignSelf: "center", padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.lg },
  balance: { gap: spacing.xs },
  balanceLabel: { ...text.titleSm, color: colors.onSurfaceVariant },
  points: { ...text.headlineLg, color: colors.primary },
  nextTier: { ...text.bodyMd, color: colors.onSurfaceVariant },
  section: { gap: spacing.sm },
});
