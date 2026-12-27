import { Ionicons } from "@expo/vector-icons";
import { BottomTabNavigationProp } from "@react-navigation/bottom-tabs";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import React, { useCallback, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { api } from "../api/client";
import { Reward, Store, WalletData } from "../api/types";
import { StoreLogo } from "../components/StoreLogo";
import { Button, Card, EmptyText, PageHeader, Pill, ProgressBar, ScreenState, SectionError, SectionHeader, TextLink } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { performCheckin } from "../lib/checkin";
import { notify } from "../lib/dialogs";
import { pts } from "../lib/format";
import { formatMultiplier, hasMultiplier } from "../lib/multiplier";
import { TabParamList } from "../navigation/types";
import { colors, radius, spacing, text, tierLabels, tierName } from "../theme";

export default function HomeScreen() {
  const { user } = useAuth();
  const navigation = useNavigation<BottomTabNavigationProp<TabParamList>>();
  const [wallet, setWallet] = useState<WalletData | null>(null);
  // null: no se pudieron cargar; lo demás de la pantalla sigue disponible.
  const [rewards, setRewards] = useState<Reward[] | null>([]);
  const [stores, setStores] = useState<Store[] | null>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [checkingIn, setCheckingIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Las recargas pueden encimarse: solo la última escribe.
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    const optional = <T,>(path: string) => api.get<T>(path).then((res) => res.data, () => null);
    try {
      const [walletRes, rewardsData, storesData] = await Promise.all([
        api.get<WalletData>("/wallet"),
        optional<Reward[]>("/wallet/rewards"),
        optional<Store[]>("/stores"),
      ]);
      if (seq !== loadSeq.current) return;
      setWallet(walletRes.data);
      setRewards(rewardsData);
      setStores(storesData);
      setError(null);
    } catch {
      if (seq === loadSeq.current) setError("No se pudo cargar tu información. Verifica tu conexión.");
    } finally {
      if (seq === loadSeq.current) setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  function retry() {
    setError(null);
    void load();
  }

  async function handleCheckin() {
    setCheckingIn(true);
    try {
      const outcome = await performCheckin();
      if (outcome.status === "success") {
        notify(`+${pts(outcome.result.pointsEarned ?? 0)} en ${outcome.result.store?.name}`, "¡Visita confirmada! Tus puntos ya se acreditaron.");
        await load();
      } else if (outcome.status === "no_result" && outcome.result.reason === "COOLDOWN") {
        notify("Ya registramos tu visita", `Puedes volver a sumar puntos por visita en ${outcome.result.nearestStore?.name} 30 minutos después de la última.`);
      } else if (outcome.status === "no_result" && outcome.result.reason === "DAILY_LIMIT") {
        notify("Llegaste al máximo de hoy", "Ya sumaste todos los puntos por visita de este día. Mañana puedes volver a sumar.");
      } else if (outcome.status === "no_result" && outcome.result.nearestStore) {
        notify(
          "Fuera de rango",
          `Acércate a ${outcome.result.nearestStore.name} (a ${outcome.result.nearestStore.distanceMeters} m) para ganar puntos.`
        );
      } else if (outcome.status === "permission_denied") {
        notify("Permiso de ubicación necesario", "Activa el acceso a tu ubicación para acreditar puntos por visita.");
      } else if (outcome.status === "error") {
        notify("No se pudo registrar tu visita", outcome.message);
      } else {
        notify("Sin locales cercanos", "No hay locales con ubicación registrada por ahora.");
      }
    } finally {
      setCheckingIn(false);
    }
  }

  if (!wallet) return <ScreenState error={error} onRetry={retry} />;

  const nextTierAt = wallet.points + wallet.pointsToNext;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} tintColor={colors.primary} />}
    >
      <PageHeader title={`Hola, ${wallet.name.split(" ")[0]}`} subtitle={user?.plaza?.name} />

      {error ? <SectionError message="No pudimos actualizar tu información. Ves los últimos datos." onRetry={retry} /> : null}

      <View style={styles.tierCard}>
        <View style={styles.tierTop}>
          <View style={styles.flex}>
            <Pill label={tierLabels[wallet.tier] ?? wallet.tier} />
            <Text style={styles.points}>{pts(wallet.points)}</Text>
          </View>
          <View style={styles.medal}>
            <Ionicons name="ribbon-outline" size={24} color={colors.onPrimaryContainer} />
          </View>
        </View>
        {wallet.nextTier ? (
          <View style={styles.progress}>
            <View style={styles.progressLabels}>
              <Text style={styles.nextTier}>{tierLabels[wallet.nextTier] ?? wallet.nextTier}</Text>
              <Text style={styles.missing}>Te faltan {pts(wallet.pointsToNext)}</Text>
            </View>
            <ProgressBar label={`Progreso al nivel ${tierName(wallet.nextTier)}`} value={wallet.points} max={nextTierAt} onPrimary />
          </View>
        ) : (
          <Text style={styles.nextTier}>Ya estás en el nivel más alto.</Text>
        )}
        <Button label="Canjear" accessibilityLabel="Canjear puntos en la billetera" variant="inverse" onPress={() => navigation.navigate("Billetera", { section: "recompensas" })} />
      </View>

      <Card style={styles.checkin}>
        <Text style={styles.cardTitle}>¿Estás en la plaza?</Text>
        <Text style={styles.cardText}>Registra tu visita cerca de un local participante y suma puntos.</Text>
        <Button label="Registrar mi visita" icon="location-outline" variant="outline" onPress={handleCheckin} loading={checkingIn} />
      </Card>

      <View style={styles.section}>
        <SectionHeader title="Recompensas" action={<TextLink label="Ver todas" accessibilityLabel="Ver todas las recompensas" onPress={() => navigation.navigate("Billetera", { section: "recompensas" })} />} />
        {rewards === null ? (
          <SectionError message="No pudimos cargar las recompensas." onRetry={retry} />
        ) : rewards.length === 0 ? (
          <EmptyText>No hay nuevas recompensas por ahora.</EmptyText>
        ) : (
          rewards.slice(0, 3).map((r) => {
            const missing = r.pointsCost - wallet.points;
            return (
              <Pressable
                key={r.id}
                onPress={() => navigation.navigate("Billetera", { section: "recompensas" })}
                accessibilityRole="button"
                accessibilityLabel={`${r.title}, ${r.store ?? "toda la plaza"}, ${pts(r.pointsCost)}${missing > 0 ? `, te faltan ${pts(missing)}` : ""}`}
                style={({ pressed }) => pressed && styles.pressed}
              >
                <Card style={styles.row}>
                  <View style={styles.icon}>
                    <Ionicons name="gift-outline" size={20} color={colors.primary} />
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.rowTitle}>{r.title}</Text>
                    <Text style={styles.rowMeta}>{r.store ?? "Toda la plaza"}</Text>
                  </View>
                  <View style={styles.costRow}>
                    {missing > 0 ? <Ionicons name="lock-closed-outline" size={16} color={colors.onSurfaceVariant} /> : null}
                    <Text style={[styles.cost, missing > 0 && styles.costLocked]}>{pts(r.pointsCost)}</Text>
                  </View>
                </Card>
              </Pressable>
            );
          })
        )}
      </View>

      <View style={styles.section}>
        <SectionHeader title="Locales participantes" action={<TextLink label="Ver directorio" onPress={() => navigation.navigate("Directorio")} />} />
        {stores === null ? (
          <SectionError message="No pudimos cargar los locales." onRetry={retry} />
        ) : stores.length === 0 ? (
          <EmptyText>Todavía no hay locales participantes.</EmptyText>
        ) : (
          <Card style={styles.list}>
            {stores.slice(0, 3).map((s, i) => (
              <View key={s.id} style={[styles.storeRow, i > 0 && styles.divider]}>
                <StoreLogo name={s.name} logoUrl={s.logoUrl} load={stores} />
                <View style={styles.flex}>
                  <Text style={styles.rowTitle}>{s.name}</Text>
                  <Text style={styles.rowMeta}>{[s.category, s.location].filter(Boolean).join(" · ")}</Text>
                  {hasMultiplier(s.pointsPerUnit) && (
                    <Text style={styles.multiplier}>Gana {formatMultiplier(s.pointsPerUnit)}x puntos</Text>
                  )}
                </View>
              </View>
            ))}
          </Card>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: colors.background },
  content: { width: "100%", maxWidth: 640, alignSelf: "center", padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.lg },
  tierCard: { backgroundColor: colors.primary, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.md },
  tierTop: { flexDirection: "row", alignItems: "flex-start", gap: spacing.md },
  points: { ...text.displayLgMobile, color: colors.onPrimary, marginTop: spacing.sm },
  medal: { width: 44, height: 44, borderRadius: radius.md, backgroundColor: colors.primaryContainer, alignItems: "center", justifyContent: "center" },
  progress: { gap: spacing.sm },
  progressLabels: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: spacing.md },
  nextTier: { ...text.labelLg, color: colors.onPrimary },
  missing: { ...text.bodyMd, color: colors.onPrimaryContainer },
  checkin: { gap: spacing.sm },
  cardTitle: { ...text.titleMd, color: colors.onSurface },
  cardText: { ...text.bodyMd, color: colors.onSurfaceVariant, marginBottom: spacing.xs },
  section: { gap: spacing.sm },
  costRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.gutterMd },
  icon: { width: 44, height: 44, borderRadius: radius.md, borderWidth: 1, borderColor: colors.outlineVariant, backgroundColor: colors.surfaceContainerLow, alignItems: "center", justifyContent: "center" },
  rowTitle: { ...text.titleSm, color: colors.onSurface },
  rowMeta: { ...text.bodySm, color: colors.onSurfaceVariant, marginTop: 2 },
  cost: { ...text.monoMd, color: colors.primary },
  costLocked: { color: colors.onSurfaceVariant },
  list: { paddingVertical: 0 },
  storeRow: { flexDirection: "row", alignItems: "center", gap: spacing.gutterMd, paddingVertical: spacing.gutterMd },
  divider: { borderTopWidth: 1, borderTopColor: colors.outlineVariant },
  multiplier: { ...text.labelMd, color: colors.onSecondaryContainer, marginTop: 2 },
  pressed: { opacity: 0.7 },
});
