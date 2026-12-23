import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { api } from "../api/client";
import { Store, WalletData } from "../api/types";
import { typeLabel } from "../components/CouponCard";
import { useAuth } from "../context/AuthContext";
import { performCheckin } from "../lib/checkin";
import { formatMultiplier, hasMultiplier } from "../lib/multiplier";
import { colors, radius, spacing, tierLabels, typography } from "../theme";

const CARD_GRADIENTS: [string, string][] = [
  [colors.primary, colors.primaryDark],
  ["#78350F", "#451A03"],
  ["#312E81", "#1E1B4B"],
];

export default function HomeScreen() {
  const { user } = useAuth();
  const navigation = useNavigation<any>();
  const [wallet, setWallet] = useState<WalletData | null>(null);
  const [stores, setStores] = useState<Store[]>([]);
  const [loading, setLoading] = useState(true);
  const [checkingIn, setCheckingIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [walletRes, storesRes] = await Promise.all([api.get<WalletData>("/wallet"), api.get<Store[]>("/stores")]);
      setWallet(walletRes.data);
      setStores(storesRes.data.slice(0, 2));
      setError(null);
    } catch {
      setError("No se pudo cargar tu información. Verifica tu conexión.");
    }
  }, []);

  const retry = useCallback(() => {
    setLoading(true);
    load().finally(() => setLoading(false));
  }, [load]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      setLoading(true);
      load().finally(() => active && setLoading(false));
      return () => {
        active = false;
      };
    }, [load])
  );

  async function handleCheckin() {
    setCheckingIn(true);
    try {
      const outcome = await performCheckin();
      if (outcome.status === "success") {
        Alert.alert(
          `+${outcome.result.pointsEarned} pts en ${outcome.result.store?.name}`,
          "¡Visita confirmada! Tus puntos ya se acreditaron."
        );
        await load();
      } else if (outcome.status === "no_result" && outcome.result.reason === "COOLDOWN") {
        Alert.alert("Ya registramos tu visita", `Vuelve a intentarlo más tarde en ${outcome.result.nearestStore?.name}.`);
      } else if (outcome.status === "no_result" && outcome.result.nearestStore) {
        Alert.alert(
          "Fuera de rango",
          `Acércate a ${outcome.result.nearestStore.name} (a ${outcome.result.nearestStore.distanceMeters} m) para ganar puntos.`
        );
      } else if (outcome.status === "permission_denied") {
        Alert.alert("Permiso de ubicación necesario", "Activa el acceso a tu ubicación para acreditar puntos por visita.");
      } else if (outcome.status === "error") {
        Alert.alert("No se pudo verificar tu ubicación", outcome.message);
      } else {
        Alert.alert("Sin locales cercanos", "No hay tiendas con ubicación registrada por ahora.");
      }
    } finally {
      setCheckingIn(false);
    }
  }

  if (!loading && !wallet) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>{error ?? "Sin datos"}</Text>
        <Pressable style={styles.retryButton} onPress={retry} accessibilityRole="button">
          <Text style={styles.retryText}>Reintentar</Text>
        </Pressable>
      </View>
    );
  }

  if (loading || !wallet) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.primary} size="large" />
      </View>
    );
  }

  const perks = wallet.activeCoupons.filter((c) => c.type === "PERK" && !c.store);
  const campaigns = wallet.activeCoupons.filter((c) => !(c.type === "PERK" && !c.store));
  const progress = wallet.nextTier ? wallet.points / (wallet.points + wallet.pointsToNext) : 1;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{user?.name.charAt(0)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.welcomeLabel}>BIENVENIDO</Text>
            <Text style={styles.welcomeName}>{user?.name.split(" ")[0]}</Text>
          </View>
          <Text style={styles.logo}>LOYVANTA</Text>
          <Text style={styles.bell}>🔔</Text>
        </View>

        <View style={styles.tierCard}>
          <View style={styles.tierCardTop}>
            <View>
              <Text style={styles.tierCardLabel}>MIEMBRO {tierLabels[wallet.tier]?.replace("Nivel ", "").toUpperCase()}</Text>
              <Text style={styles.tierPoints}>{wallet.points.toLocaleString("es-MX")}</Text>
              <Text style={styles.tierCaption}>Puntos Loyvanta</Text>
            </View>
            <View style={styles.medal}>
              <Text style={{ fontSize: 20 }}>🏅</Text>
            </View>
          </View>

          {wallet.nextTier && (
            <>
              <Text style={styles.nextLevelLabel}>PRÓXIMO NIVEL: {wallet.nextTier}</Text>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${Math.min(progress * 100, 100)}%` }]} />
              </View>
            </>
          )}
          <Pressable style={styles.redeemButton} onPress={() => navigation.navigate("Billetera")}>
            <Text style={styles.redeemButtonText}>Canjear</Text>
          </Pressable>
        </View>

        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>Campañas Destacadas</Text>
          <Text style={styles.sectionLink}>Ver todas</Text>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
          {campaigns.slice(0, 3).map((c, i) => (
            <LinearGradient
              key={c.id}
              colors={CARD_GRADIENTS[i % CARD_GRADIENTS.length]}
              style={styles.campaignCard}
            >
              <Text style={styles.campaignTag}>{(c.store ?? typeLabel[c.type]).toUpperCase()}</Text>
              <Text style={styles.campaignTitle}>{c.title}</Text>
              <Text style={styles.campaignSubtitle}>{c.description}</Text>
            </LinearGradient>
          ))}
        </ScrollView>

        <Text style={styles.sectionTitle}>Locales Cercanos</Text>
        {stores.map((s) => (
          <Pressable key={s.id} style={styles.storeRow} onPress={() => navigation.navigate("Directorio")}>
            <View style={styles.storeIcon}>
              <Text style={{ fontSize: 16 }}>🏬</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.storeName}>{s.name}</Text>
              <Text style={styles.storeMeta}>
                {s.category}
                {s.location ? ` · ${s.location}` : ""}
              </Text>
            </View>
            {hasMultiplier(s.pointsPerUnit) && (
              <Text style={styles.storePoints}>Gana {formatMultiplier(s.pointsPerUnit)}x puntos</Text>
            )}
            <Text style={styles.chevron}>›</Text>
          </Pressable>
        ))}

        {perks.length > 0 && (
          <>
            <Text style={styles.sectionTitle}>
              Tus beneficios
            </Text>
            <View style={styles.perksRow}>
              {perks.slice(0, 2).map((p) => (
                <View key={p.id} style={styles.perkCard}>
                  <Text style={{ fontSize: 18 }}>✦</Text>
                  <Text style={styles.perkTitle}>{p.title}</Text>
                  <Text style={styles.perkDescription}>{p.description}</Text>
                </View>
              ))}
            </View>
          </>
        )}
      </ScrollView>

      <Pressable style={styles.fab} onPress={handleCheckin} disabled={checkingIn}>
        {checkingIn ? (
          <ActivityIndicator color={colors.textOnPrimary} />
        ) : (
          <Text style={{ fontSize: 20 }}>📍</Text>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: spacing.md, paddingBottom: spacing.xl * 2 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background, padding: spacing.lg },
  errorText: { color: colors.textSecondary, textAlign: "center", marginBottom: spacing.md },
  retryButton: { backgroundColor: colors.primary, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderRadius: radius.sm },
  retryText: { color: colors.textOnPrimary, fontWeight: "700" },
  header: { flexDirection: "row", alignItems: "center", marginBottom: spacing.lg, gap: spacing.sm },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: radius.full,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: colors.secondary, fontWeight: "700" },
  welcomeLabel: { fontSize: 10, fontWeight: "700", color: colors.textMuted, letterSpacing: 0.5 },
  welcomeName: { fontSize: 14, fontWeight: "700", color: colors.textPrimary },
  logo: { fontSize: 16, fontWeight: "800", color: colors.textPrimary, letterSpacing: 1 },
  bell: { marginLeft: spacing.sm },
  tierCard: {
    backgroundColor: colors.primaryDark,
    borderRadius: radius.lg,
    padding: spacing.lg,
    marginBottom: spacing.lg,
  },
  tierCardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  tierCardLabel: { color: colors.textMuted, fontSize: 11, fontWeight: "700", letterSpacing: 0.5 },
  tierPoints: { color: colors.textOnPrimary, fontSize: 34, fontWeight: "800", marginTop: 4 },
  tierCaption: { color: colors.textMuted, fontSize: 12 },
  medal: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    backgroundColor: colors.secondaryDark,
    alignItems: "center",
    justifyContent: "center",
  },
  nextLevelLabel: { color: colors.textMuted, fontSize: 10, fontWeight: "700", marginTop: spacing.md, letterSpacing: 0.5 },
  progressTrack: { height: 5, borderRadius: radius.full, backgroundColor: "rgba(255,255,255,0.15)", marginTop: 6 },
  progressFill: { height: 5, borderRadius: radius.full, backgroundColor: colors.secondary },
  redeemButton: {
    marginTop: spacing.md,
    backgroundColor: colors.textOnPrimary,
    borderRadius: radius.sm,
    paddingVertical: 10,
    alignItems: "center",
  },
  redeemButtonText: { color: colors.primary, fontWeight: "700", fontSize: 13 },
  sectionHeaderRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  sectionTitle: { ...typography.h2, color: colors.textPrimary, marginBottom: spacing.sm, marginTop: spacing.md },
  sectionLink: { fontSize: 12, fontWeight: "700", color: colors.tertiary },
  campaignCard: { width: 220, borderRadius: radius.md, padding: spacing.md, justifyContent: "flex-end", minHeight: 120 },
  campaignTag: { color: colors.secondary, fontSize: 10, fontWeight: "700", letterSpacing: 0.5, marginBottom: 4 },
  campaignTitle: { color: colors.textOnPrimary, fontSize: 15, fontWeight: "700" },
  campaignSubtitle: { color: colors.textMuted, fontSize: 11, marginTop: 2 },
  storeRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.sm,
    marginBottom: spacing.sm,
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  storeIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    backgroundColor: colors.background,
    alignItems: "center",
    justifyContent: "center",
  },
  storeName: { fontWeight: "700", fontSize: 13, color: colors.textPrimary },
  storeMeta: { fontSize: 11, color: colors.textSecondary, marginTop: 1 },
  storePoints: { fontSize: 12, fontWeight: "700", color: colors.secondaryDark },
  chevron: { fontSize: 18, color: colors.textMuted, marginLeft: 2 },
  perksRow: { flexDirection: "row", gap: spacing.sm },
  perkCard: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  perkTitle: { fontWeight: "700", fontSize: 13, color: colors.textPrimary, marginTop: 6 },
  perkDescription: { fontSize: 11, color: colors.textSecondary, marginTop: 2 },
  fab: {
    position: "absolute",
    right: spacing.lg,
    bottom: spacing.lg,
    width: 54,
    height: 54,
    borderRadius: radius.full,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
});
