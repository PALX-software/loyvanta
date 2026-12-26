import { useFocusEffect } from "@react-navigation/native";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";
import { api } from "../api/client";
import { HistoryItem } from "../api/types";
import ChangePassword from "../components/ChangePassword";
import CloseAccount from "../components/CloseAccount";
import { fetchNotice, NoticeLink } from "../components/MemberNotice";
import MovementList from "../components/MovementList";
import { Button, Card, EmptyText, Initial, SectionError, SectionHeader } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { colors, spacing, text } from "../theme";

export default function ProfileScreen() {
  const { user, logout } = useAuth();
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const [historyError, setHistoryError] = useState(false);

  const [noticeUrl, setNoticeUrl] = useState<string | null>(null);

  // Solo un enlace: si no carga, el perfil sigue igual.
  useEffect(() => {
    fetchNotice().then(({ url }) => setNoticeUrl(url), () => {});
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryError(false);
    try {
      const res = await api.get<HistoryItem[]>("/wallet/history");
      setHistory(res.data);
    } catch {
      setHistoryError(true);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadHistory();
    }, [loadHistory])
  );

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <Card style={styles.identity}>
        <Initial name={user?.name ?? ""} size={56} strong />
        <View style={styles.flex}>
          <Text style={styles.name} accessibilityRole="header">{user?.name}</Text>
          <Text style={styles.email}>{user?.email}</Text>
          {user?.plaza ? <Text style={styles.email}>{user.plaza.name}</Text> : null}
        </View>
      </Card>

      <View style={styles.section}>
        <SectionHeader title="Historial" />
        {historyError ? <SectionError message="No pudimos cargar tu historial." onRetry={loadHistory} /> : null}
        {!history && !historyError ? <ActivityIndicator accessible color={colors.primary} accessibilityLabel="Cargando tu historial" /> : null}
        {history?.length === 0 ? <EmptyText>Todavía no tienes movimientos.</EmptyText> : null}
        {history && history.length > 0 ? <MovementList items={history} /> : null}
      </View>

      <Button label="Cerrar sesión" icon="log-out-outline" variant="outline" onPress={() => void logout()} />
      <ChangePassword />
      <CloseAccount onClosed={logout} />
      {noticeUrl ? <NoticeLink url={noticeUrl} /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: colors.background },
  content: { width: "100%", maxWidth: 640, alignSelf: "center", padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.lg },
  identity: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  name: { ...text.headlineMd, color: colors.onSurface },
  email: { ...text.bodyMd, color: colors.onSurfaceVariant },
  section: { gap: spacing.sm },
});
