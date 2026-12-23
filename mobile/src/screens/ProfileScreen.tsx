import { useFocusEffect } from "@react-navigation/native";
import React, { useCallback, useRef, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { api, isNoResponse, isUnauthorized, serverMessage } from "../api/client";
import { HistoryItem, SubscriptionData } from "../api/types";
import { useAuth } from "../context/AuthContext";
import { confirmAsync, notify } from "../lib/dialogs";
import { colors, radius, spacing, typography } from "../theme";

export default function ProfileScreen() {
  const { user, logout } = useAuth();
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [subscription, setSubscription] = useState<SubscriptionData | null>(null);
  const [subLoading, setSubLoading] = useState(false);
  const [subError, setSubError] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const cancelInFlight = useRef(false);

  const loadSubscription = useCallback(async () => {
    try {
      const res = await api.get<SubscriptionData>("/subscription");
      setSubscription(res.data);
      setSubError(false);
    } catch {
      setSubError(true);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const res = await api.get<HistoryItem[]>("/wallet/history");
      setHistory(res.data);
      setHistoryError(false);
    } catch {
      setHistoryError(true);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadHistory();
      loadSubscription();
    }, [loadHistory, loadSubscription])
  );

  async function handleSubscribe() {
    setSubLoading(true);
    try {
      const { data } = await api.post<{ url: string }>("/subscription/checkout");
      await Linking.openURL(data.url);
    } catch (e) {
      if (isUnauthorized(e)) return;
      notify("No se pudo continuar", serverMessage(e) ?? "Intenta de nuevo más tarde.");
    } finally {
      setSubLoading(false);
    }
  }

  async function handleCancel() {
    if (cancelInFlight.current) return;
    cancelInFlight.current = true;
    try {
      const confirmed = await confirmAsync({
        title: "¿Cancelar Loyvanta Elite?",
        message:
          "Ya no se te volverá a cobrar. Conservas los beneficios Elite hasta el fin del periodo que ya pagaste, y puedes reanudar antes de esa fecha.",
        confirmText: "Cancelar suscripción",
        cancelText: "Mantener Elite",
        destructive: true,
      });
      if (!confirmed) return;

      setSubLoading(true);
      try {
        await api.post("/subscription/cancel");
        notify("Suscripción cancelada", "Ya no se renovará. Conservas Elite hasta el fin del periodo pagado.");
      } catch (e) {
        if (isUnauthorized(e)) return;
        if (isNoResponse(e)) {
          notify(
            "No pudimos confirmar la cancelación",
            "Revisa tu conexión. Actualizamos el estado de tu suscripción; revísalo antes de intentarlo de nuevo."
          );
        } else {
          notify("No se pudo cancelar", serverMessage(e) ?? "Intenta de nuevo más tarde.");
        }
      }
      await loadSubscription();
    } finally {
      setSubLoading(false);
      cancelInFlight.current = false;
    }
  }

  async function handleResume() {
    if (cancelInFlight.current) return;
    cancelInFlight.current = true;
    setSubLoading(true);
    try {
      await api.post("/subscription/resume");
      notify("Elite reanudado", "Tu membresía se renovará normalmente.");
    } catch (e) {
      if (!isUnauthorized(e)) notify("No se pudo reanudar", serverMessage(e) ?? "Intenta de nuevo más tarde.");
    } finally {
      await loadSubscription();
      setSubLoading(false);
      cancelInFlight.current = false;
    }
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{user?.name.charAt(0)}</Text>
      </View>
      <Text style={styles.name}>{user?.name}</Text>
      <Text style={styles.email}>{user?.email}</Text>

      {subError && !subscription && (
        <View style={styles.errorCard}>
          <Text style={styles.errorText}>No pudimos cargar tu suscripción.</Text>
          <Pressable style={styles.retryButton} onPress={loadSubscription} accessibilityRole="button">
            <Text style={styles.retryText}>Reintentar</Text>
          </Pressable>
        </View>
      )}

      {subscription && (
        <View style={styles.eliteCard}>
          {subscription.isElite ? (
            <>
              <Text style={styles.eliteBadge}>★ LOYVANTA ELITE ACTIVA</Text>
              {subscription.renewsAt && (
                <Text style={styles.eliteText}>
                  {subscription.cancelAtPeriodEnd ? "Tu Elite sigue activo hasta el " : "Se renueva el "}
                  {new Date(subscription.renewsAt).toLocaleDateString("es-MX", { day: "2-digit", month: "long" })}
                </Text>
              )}
              {subscription.cancelAtPeriodEnd ? (
                <Pressable style={styles.eliteButton} onPress={handleResume} disabled={subLoading} accessibilityRole="button">
                  <Text style={styles.eliteButtonText}>{subLoading ? "..." : "Reanudar Elite"}</Text>
                </Pressable>
              ) : (
                <Pressable style={styles.eliteButtonOutline} onPress={handleCancel} disabled={subLoading} accessibilityRole="button">
                  <Text style={styles.eliteButtonOutlineText}>{subLoading ? "..." : "Cancelar suscripción"}</Text>
                </Pressable>
              )}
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
      {historyError ? (
        <View style={styles.errorCard}>
          <Text style={styles.errorText}>No pudimos cargar tu historial.</Text>
          <Pressable style={styles.retryButton} onPress={loadHistory} accessibilityRole="button">
            <Text style={styles.retryText}>Reintentar</Text>
          </Pressable>
        </View>
      ) : (
        history.length === 0 && <Text style={styles.emptyText}>Aún no hay movimientos.</Text>
      )}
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
  errorCard: {
    width: "100%",
    alignItems: "center",
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  errorText: { color: colors.textSecondary, fontSize: 13, textAlign: "center", marginBottom: spacing.sm },
  retryButton: {
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.sm,
  },
  retryText: { color: colors.textOnPrimary, fontWeight: "700" },
});
