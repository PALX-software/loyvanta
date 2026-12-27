import React, { useCallback, useEffect, useRef, useState } from "react";
import { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import { useFocusEffect } from "@react-navigation/native";
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { api, isNoResponse, isUnauthorized, serverMessage } from "../api/client";
import { ClaimRewardResult, HistoryItem, Reward, WalletCoupon, WalletData } from "../api/types";
import CouponCard from "../components/CouponCard";
import CouponCodeModal from "../components/CouponCodeModal";
import MembershipCard from "../components/MembershipCard";
import MovementList from "../components/MovementList";
import RewardCard from "../components/RewardCard";
import { Card, EmptyText, PageHeader, ScreenState, SectionError, SectionHeader, TextLink } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { confirmAsync, notify } from "../lib/dialogs";
import { longDate, pts } from "../lib/format";
import { TabParamList } from "../navigation/types";
import { colors, radius, spacing, text, tierName } from "../theme";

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
  const [showing, setShowing] = useState<WalletCoupon | null>(null);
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

  // Ref-based guard of the claim: React state updates are async, so a fast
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

  const busy = claimingId !== null;
  // Las promociones de una misma campaña de la plaza se muestran juntas, antes que las demás.
  const campaigns = [...new Map((rewards ?? []).flatMap((r) => (r.campaign ? [[r.campaign.id, r.campaign] as const] : []))).values()]
    .sort((a, b) => a.endsAt.localeCompare(b.endsAt));
  const others = rewards?.filter((r) => !r.campaign) ?? null;
  const rewardCard = (r: Reward) => (
    <RewardCard
      key={r.id}
      reward={r}
      points={wallet.points}
      onClaim={() => handleClaim(r, wallet.points)}
      claiming={claimingId === r.id}
      disabled={busy}
    />
  );

  return (
    <>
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
          <CouponCard key={c.id} coupon={c} onUse={() => setShowing(c)} disabled={busy} />
        ))}
      </View>

      <View style={styles.rewards} onLayout={(e) => setRewardsY(e.nativeEvent.layout.y)}>
      {campaigns.map((c) => (
        <View key={c.id} style={styles.section}>
          <View style={styles.campaign}>
            <Text accessibilityRole="header" style={styles.campaignName}>{c.name}</Text>
            <Text style={styles.campaignText}>{c.description}</Text>
            <Text style={styles.campaignText}>Hasta el {longDate(c.endsAt)}</Text>
          </View>
          {rewards?.filter((r) => r.campaign?.id === c.id).map(rewardCard)}
        </View>
      ))}
      {campaigns.length > 0 && others?.length === 0 ? null : (
      <View style={styles.section}>
        <SectionHeader
          title={campaigns.length > 0 ? "Más recompensas con puntos" : "Recompensas con puntos"}
          action={
            others !== null && others.length > REWARDS_PREVIEW ? (
              <TextLink
                label={allRewards ? "Ver menos" : `Ver todas (${others.length})`}
                accessibilityLabel={allRewards ? "Ver menos recompensas" : `Ver todas las recompensas (${others.length})`}
                onPress={() => setAllRewards((all) => !all)}
              />
            ) : null
          }
        />
        {others === null ? (
          rewardsError ? (
            <SectionError message="No pudimos cargar las recompensas." onRetry={retryLoad} />
          ) : (
            <ActivityIndicator accessible color={colors.primary} accessibilityLabel="Cargando las recompensas" />
          )
        ) : others.length === 0 ? (
          <EmptyText>No hay nuevas recompensas por ahora.</EmptyText>
        ) : (
          (allRewards ? others : others.slice(0, REWARDS_PREVIEW)).map(rewardCard)
        )}
      </View>
      )}
      </View>

      <View style={styles.section}>
        <SectionHeader title="Actividad reciente" />
        {history.length === 0 ? <EmptyText>Todavía no tienes movimientos.</EmptyText> : <MovementList items={history} />}
      </View>
    </ScrollView>
    {showing ? <CouponCodeModal coupon={showing} onClose={() => { setShowing(null); void load(); }} /> : null}
    </>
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
  rewards: { gap: spacing.lg },
  campaign: { gap: spacing.xs, padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.primary },
  campaignName: { ...text.headlineSm, color: colors.onPrimary },
  campaignText: { ...text.bodyMd, color: colors.onPrimary },
});
