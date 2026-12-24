import { useFocusEffect } from "@react-navigation/native";
import React, { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { api } from "../api/client";
import { HistoryItem } from "../api/types";
import { useAuth } from "../context/AuthContext";
import { colors, radius, spacing, typography } from "../theme";

export default function ProfileScreen() {
  const { user, logout } = useAuth();
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyError, setHistoryError] = useState(false);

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
    }, [loadHistory])
  );

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{user?.name.charAt(0)}</Text>
      </View>
      <Text style={styles.name}>{user?.name}</Text>
      <Text style={styles.email}>{user?.email}</Text>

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
