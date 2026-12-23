import { useFocusEffect } from "@react-navigation/native";
import React, { useCallback, useRef, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { api, isNoResponse, isUnauthorized, serverMessage } from "../api/client";
import { HistoryItem, PaymentProvider, SubscriptionData } from "../api/types";
import { useAuth } from "../context/AuthContext";
import { confirmAsync, notify } from "../lib/dialogs";
import { colors, radius, spacing, typography } from "../theme";

// Mismos textos que la web (web/app/miembro/dashboard/elite/page.tsx).
const PROVIDER_LABEL: Record<PaymentProvider, string> = {
  mercadopago: "Mercado Pago (tarjeta o saldo)",
  stripe: "Tarjeta de crédito o débito",
};
const SUBSCRIBE_LABEL: Record<PaymentProvider, string> = {
  mercadopago: "Suscribirme con Mercado Pago",
  stripe: "Suscribirme con tarjeta",
};
const PENDING_LABEL: Record<PaymentProvider, string> = { mercadopago: "Mercado Pago", stripe: "tarjeta" };
const CANCEL_CONFIRM =
  "Ya no se te volverá a cobrar. Conservas Elite y el doble de puntos hasta el fin del periodo que ya pagaste.";
const CANCEL_CONFIRM_MP =
  "Con Mercado Pago la cancelación es definitiva: no podrás reanudarla, pero podrás suscribirte de nuevo cuando termine el periodo.";

export default function ProfileScreen() {
  const { user, logout } = useAuth();
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [subscription, setSubscription] = useState<SubscriptionData | null>(null);
  const [subLoading, setSubLoading] = useState(false);
  const [subError, setSubError] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const cancelInFlight = useRef(false);
  const [choice, setChoice] = useState<PaymentProvider | null>(null);
  // «Elegir otra forma de pago» con un pago pendiente: el siguiente checkout lo reemplaza.
  const [replacing, setReplacing] = useState(false);

  const loadSubscription = useCallback(async () => {
    try {
      const res = await api.get<SubscriptionData>("/member/elite");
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

  const available = subscription
    ? (["mercadopago", "stripe"] as PaymentProvider[]).filter((p) => subscription.providers[p])
    : [];
  const selected: PaymentProvider | null =
    choice && available.includes(choice)
      ? choice
      : subscription && available.includes(subscription.defaultProvider)
        ? subscription.defaultProvider
        : available[0] ?? null;

  async function handleSubscribe() {
    if (!selected) return;
    setSubLoading(true);
    try {
      const body = subscription?.pendingCheckout ? { provider: selected, replacePending: true } : { provider: selected };
      const { data } = await api.post<{ url: string }>("/member/elite/checkout", body);
      setReplacing(false);
      await Linking.openURL(data.url);
    } catch (e) {
      if (isUnauthorized(e)) return;
      notify("No se pudo continuar", serverMessage(e) ?? "Intenta de nuevo más tarde.");
      await loadSubscription();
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
        message: subscription?.provider === "mercadopago" ? `${CANCEL_CONFIRM}\n\n${CANCEL_CONFIRM_MP}` : CANCEL_CONFIRM,
        confirmText: "Cancelar suscripción",
        cancelText: "Mantener Elite",
        destructive: true,
      });
      if (!confirmed) return;

      setSubLoading(true);
      try {
        await api.post("/member/elite/cancel");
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
      await api.post("/member/elite/resume");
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
              {subscription.cancelAtPeriodEnd && !subscription.canResume ? (
                <Text style={styles.eliteText}>Ya no se te cobrará. Al terminar el periodo podrás suscribirte de nuevo.</Text>
              ) : subscription.cancelAtPeriodEnd ? (
                <Pressable style={styles.eliteButton} onPress={handleResume} disabled={subLoading} accessibilityRole="button">
                  <Text style={styles.eliteButtonText}>{subLoading ? "..." : "Reanudar Elite"}</Text>
                </Pressable>
              ) : (
                <>
                  <Pressable style={styles.eliteButtonOutline} onPress={handleCancel} disabled={subLoading} accessibilityRole="button">
                    <Text style={styles.eliteButtonOutlineText}>{subLoading ? "..." : "Cancelar suscripción"}</Text>
                  </Pressable>
                  <Text style={styles.eliteNote}>
                    {subscription.provider === "mercadopago"
                      ? "Al cancelar conservas Elite hasta el fin del periodo pagado. Con Mercado Pago la cancelación es definitiva; después podrás suscribirte de nuevo."
                      : "Al cancelar conservas Elite hasta el fin del periodo pagado y ya no se renueva."}
                  </Text>
                </>
              )}
            </>
          ) : (
            <>
              <Text style={styles.eliteBadge}>★ LOYVANTA ELITE</Text>
              <Text style={styles.eliteText}>
                Gana el doble de puntos en tus compras por ${subscription.priceMxn.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN al mes, IVA incluido{typeof subscription.priceBaseMxn === "number" ? ` ($${subscription.priceBaseMxn.toLocaleString("es-MX")} + IVA)` : ""}.
              </Text>
              <Text style={styles.eliteText}>Se renueva cada mes. Si cancelas, conservas Elite hasta el fin del periodo pagado.</Text>
              {subscription.pendingCheckout && (
                <Text style={styles.eliteText}>
                  Tienes un pago con {PENDING_LABEL[subscription.pendingCheckout.provider]} sin terminar.
                  {replacing ? " Al continuar, cerramos el pago pendiente y abrimos uno nuevo con la forma de pago que elijas." : ""}
                </Text>
              )}
              {subscription.pendingCheckout && !replacing ? (
                <>
                  <Pressable
                    style={styles.eliteButton}
                    onPress={() => subscription.pendingCheckout && Linking.openURL(subscription.pendingCheckout.url)}
                    accessibilityRole="button"
                  >
                    <Text style={styles.eliteButtonText}>Continuar pago</Text>
                  </Pressable>
                  <Pressable style={styles.eliteButtonOutline} onPress={() => setReplacing(true)} accessibilityRole="button">
                    <Text style={styles.eliteButtonOutlineText}>Elegir otra forma de pago</Text>
                  </Pressable>
                </>
              ) : (
                <>
                  {available.length > 1 && (
                    <View style={styles.providerRow} accessibilityRole="radiogroup" accessibilityLabel="Forma de pago">
                      {available.map((p) => (
                        <Pressable
                          key={p}
                          style={[styles.providerOption, selected === p && styles.providerOptionSelected]}
                          onPress={() => setChoice(p)}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: selected === p }}
                        >
                          <Text style={[styles.providerText, selected === p && styles.providerTextSelected]}>
                            {PROVIDER_LABEL[p]}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  )}
                  <Pressable
                    style={styles.eliteButton}
                    onPress={handleSubscribe}
                    disabled={subLoading || !selected}
                    accessibilityRole="button"
                  >
                    <Text style={styles.eliteButtonText}>
                      {subLoading ? "Abriendo pago..." : selected ? SUBSCRIBE_LABEL[selected] : "Próximamente"}
                    </Text>
                  </Pressable>
                </>
              )}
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
  eliteNote: { color: colors.textMuted, fontSize: 11, marginTop: spacing.xs, textAlign: "center" },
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
  providerRow: { flexDirection: "row", gap: spacing.xs, marginTop: spacing.sm },
  providerOption: {
    flex: 1,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.3)",
    borderRadius: radius.sm,
    paddingVertical: 8,
    alignItems: "center",
  },
  providerOptionSelected: { borderColor: colors.secondary, backgroundColor: "rgba(255,255,255,0.1)" },
  providerText: { color: colors.textOnPrimary, fontSize: 12, fontWeight: "600" },
  providerTextSelected: { color: colors.secondary, fontWeight: "800" },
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
