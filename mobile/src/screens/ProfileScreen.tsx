import { useFocusEffect } from "@react-navigation/native";
import React, { useCallback, useState } from "react";
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { api } from "../api/client";
import { HistoryItem, SubscriptionData } from "../api/types";
import { useAuth } from "../context/AuthContext";
import { colors, radius, spacing, typography } from "../theme";

export default function ProfileScreen() {
  const { user, logout } = useAuth();
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [subscription, setSubscription] = useState<SubscriptionData | null>(null);
  const [subLoading, setSubLoading] = useState(false);

  const loadSubscription = useCallback(() => {
    api.get<SubscriptionData>("/subscription").then((res) => setSubscription(res.data));
  }, []);

  useFocusEffect(
    useCallback(() => {
      api.get<HistoryItem[]>("/wallet/history").then((res) => setHistory(res.data));
      loadSubscription();
    }, [loadSubscription])
  );

  async function handleSubscribe() {
    setSubLoading(true);
    try {
      const { data } = await api.post<{ url: string }>("/subscription/checkout");
      await Linking.openURL(data.url);
    } catch (e: any) {
      Alert.alert("No se pudo continuar", e?.response?.data?.error ?? "Intenta de nuevo más tarde.");
    } finally {
      setSubLoading(false);
    }
  }

  async function handleCancel() {
    setSubLoading(true);
    try {
      await api.post("/subscription/cancel");
      loadSubscription();
    } finally {
      setSubLoading(false);
    }
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{user?.name.charAt(0)}</Text>
      </View>
      <Text style={styles.name}>{user?.name}</Text>
      <Text style={styles.email}>{user?.email}</Text>

      {subscription && (
        <View style={styles.eliteCard}>
          {subscription.isElite ? (
            <>
              <Text style={styles.eliteBadge}>★ LOYVANTA ELITE ACTIVA</Text>
              {subscription.renewsAt && (
                <Text style={styles.eliteText}>
                  Se renueva el{" "}
                  {new Date(subscription.renewsAt).toLocaleDateString("es-MX", { day: "2-digit", month: "long" })}
                </Text>
              )}
              <Pressable style={styles.eliteButtonOutline} onPress={handleCancel} disabled={subLoading}>
                <Text style={styles.eliteButtonOutlineText}>{subLoading ? "..." : "Cancelar suscripción"}</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={styles.eliteBadge}>★ LOYVANTA ELITE</Text>
              <Text style={styles.eliteText}>
                Duplica tus puntos y desbloquea beneficios VIP al instante, desde ${subscription.priceMxn.toLocaleString("es-MX")} MXN/mes.
              </Text>
              <Pressable style={styles.eliteButton} onPress={handleSubscribe} disabled={subLoading || !subscription.configured}>
                <Text style={styles.eliteButtonText}>
                  {subLoading ? "Abriendo pago..." : subscription.configured ? "Suscribirme" : "Próximamente"}
                </Text>
              </Pressable>
            </>
          )}
        </View>
      )}

      <Text style={styles.sectionTitle}>Historial</Text>
      {history.length === 0 && <Text style={styles.emptyText}>Aún no hay movimientos.</Text>}
      {history.map((h) => (
        <View key={h.id} style={styles.historyRow}>
          <View style={styles.historyInfo}>
            <Text style={styles.historyDescription}>{h.description}</Text>
            <Text style={styles.historyDate}>
              {new Date(h.createdAt).toLocaleDateString("es-MX", { day: "2-digit", month: "short" })}
              {h.store ? ` · ${h.store}` : ""}
            </Text>
          </View>
          <Text style={[styles.historyAmount, h.amount < 0 ? styles.negative : styles.positive]}>
            {h.amount > 0 ? "+" : ""}
            {h.amount} pts
          </Text>
        </View>
      ))}

      <Pressable style={styles.logoutButton} onPress={logout}>
        <Text style={styles.logoutText}>Cerrar sesión</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.md, alignItems: "center", paddingBottom: spacing.xl },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: radius.full,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    marginTop: spacing.md,
  },
  avatarText: { color: colors.secondary, fontSize: 28, fontWeight: "700" },
  name: { ...typography.h1, color: colors.textPrimary, marginTop: spacing.md },
  email: { color: colors.textSecondary, fontSize: 13, marginBottom: spacing.lg },
  eliteCard: {
    width: "100%",
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  eliteBadge: { color: colors.secondary, fontWeight: "800", fontSize: 12, letterSpacing: 0.5 },
  eliteText: { color: colors.textMuted, fontSize: 12, marginTop: spacing.xs },
  eliteButton: {
    marginTop: spacing.sm,
    backgroundColor: colors.secondary,
    borderRadius: radius.sm,
    paddingVertical: 10,
    alignItems: "center",
  },
  eliteButtonText: { color: colors.primary, fontWeight: "800", fontSize: 13 },
  eliteButtonOutline: {
    marginTop: spacing.sm,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.3)",
    borderRadius: radius.sm,
    paddingVertical: 10,
    alignItems: "center",
  },
  eliteButtonOutlineText: { color: colors.textOnPrimary, fontWeight: "700", fontSize: 13 },
  sectionTitle: { ...typography.h2, color: colors.textPrimary, alignSelf: "flex-start", marginBottom: spacing.sm },
  emptyText: { color: colors.textMuted, fontSize: 13, alignSelf: "flex-start" },
  historyRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
    width: "100%",
    borderWidth: 1,
    borderColor: colors.border,
  },
  historyInfo: { flex: 1 },
  historyDescription: { fontWeight: "600", fontSize: 13, color: colors.textPrimary },
  historyDate: { fontSize: 11, color: colors.textSecondary, marginTop: 2 },
  historyAmount: { fontWeight: "700", fontSize: 13 },
  positive: { color: colors.success },
  negative: { color: colors.danger },
  logoutButton: {
    marginTop: spacing.lg,
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: radius.sm,
    paddingVertical: 12,
    paddingHorizontal: spacing.xl,
  },
  logoutText: { color: colors.danger, fontWeight: "700" },
});
