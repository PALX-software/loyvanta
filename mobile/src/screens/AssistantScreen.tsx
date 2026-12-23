import { Ionicons } from "@expo/vector-icons";
import React, { useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import FormattedText from "../components/FormattedText";
import {
  ChatError,
  ChatMessage,
  describeReplyMeta,
  MAX_MESSAGE_LENGTH,
  nextMessageId,
  sendAssistantChat,
  toChatError,
} from "../lib/assistant";
import { colors, radius, spacing, typography } from "../theme";

const SUGGESTIONS = [
  "¿Cuántos puntos me faltan para el siguiente nivel?",
  "¿Cómo funciona Loyvanta Elite?",
  "¿Mis puntos vencen?",
];

export default function AssistantScreen() {
  const insets = useSafeAreaInsets();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ChatError | null>(null);
  const scrollRef = useRef<ScrollView>(null);

  async function send(text: string) {
    const question = text.trim();
    if (!question || loading) return;

    const userMessage: ChatMessage = { id: nextMessageId(), role: "user", content: question };
    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    setInput("");
    setError(null);
    setLoading(true);

    try {
      const res = await sendAssistantChat(nextMessages);
      setMessages((prev) => [
        ...prev,
        {
          id: res.runId || nextMessageId(),
          role: "assistant",
          content: res.reply ?? "",
          toolCalls: res.toolCalls,
          sources: res.sources,
        },
      ]);
    } catch (err) {
      // Drop the unanswered question and put it back in the input so it can be retried.
      setMessages((prev) => prev.filter((m) => m.id !== userMessage.id));
      setInput(question);
      setError(toChatError(err));
    } finally {
      setLoading(false);
    }
  }

  function reset() {
    setMessages([]);
    setError(null);
    setInput("");
  }

  const empty = messages.length === 0;
  const canSend = !loading && input.trim().length > 0;

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { paddingTop: insets.top }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.title}>Asistente Loyvanta</Text>
          <Text style={styles.subtitle}>Pregunta por tus puntos, tu nivel, tus cupones o el programa.</Text>
        </View>
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.messages}
        contentContainerStyle={[styles.messagesContent, empty && !error && styles.messagesContentEmpty]}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
      >
        {empty && !error && (
          <View style={styles.emptyState}>
            <View style={styles.emptyIcon}>
              <Ionicons name="sparkles" size={22} color={colors.secondary} />
            </View>
            <Text style={styles.emptyTitle}>¿En qué te ayudo hoy?</Text>
            <Text style={styles.emptyText}>
              Pregunta sobre tus puntos o sobre el programa de lealtad Loyvanta. Prueba con alguna de estas:
            </Text>
            <View style={styles.suggestions}>
              {SUGGESTIONS.map((s) => (
                <Pressable
                  key={s}
                  onPress={() => send(s)}
                  style={({ pressed }) => [styles.suggestion, pressed && styles.dimmed]}
                  accessibilityRole="button"
                >
                  <Text style={styles.suggestionText}>{s}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        {messages.map((m) =>
          m.role === "user" ? (
            <View key={m.id} style={styles.userRow}>
              <View style={[styles.bubble, styles.userBubble]}>
                <Text style={styles.userText}>{m.content}</Text>
              </View>
            </View>
          ) : (
            <View key={m.id} style={styles.assistantRow}>
              <View style={[styles.bubble, styles.assistantBubble]}>
                <FormattedText text={m.content} style={styles.assistantText} />
              </View>
              {describeReplyMeta(m) && <Text style={styles.meta}>{describeReplyMeta(m)}</Text>}
            </View>
          )
        )}

        {loading && (
          <View style={styles.assistantRow}>
            <View style={[styles.bubble, styles.assistantBubble, styles.loadingBubble]}>
              <ActivityIndicator size="small" color={colors.textSecondary} />
              <Text style={styles.loadingText}>Consultando datos...</Text>
            </View>
          </View>
        )}

        {error && <ErrorNotice error={error} onRetry={() => send(input)} onDismiss={() => setError(null)} />}
      </ScrollView>

      <View style={styles.composer}>
        <View style={styles.inputRow}>
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder="Escribe tu pregunta..."
            placeholderTextColor={colors.textMuted}
            multiline
            maxLength={MAX_MESSAGE_LENGTH}
            style={styles.input}
            accessibilityLabel="Pregunta para el asistente"
          />
          <Pressable
            onPress={() => send(input)}
            disabled={!canSend}
            style={({ pressed }) => [styles.sendButton, (!canSend || pressed) && styles.dimmed]}
            accessibilityRole="button"
            accessibilityLabel="Enviar"
          >
            <Ionicons name="send" size={18} color={colors.textOnPrimary} />
          </Pressable>
        </View>
        <View style={styles.footerRow}>
          <Text style={styles.disclaimer}>Las respuestas pueden contener errores.</Text>
          {!empty && (
            <Pressable
              onPress={reset}
              disabled={loading}
              style={({ pressed }) => [styles.newButton, (pressed || loading) && styles.dimmed]}
              accessibilityRole="button"
            >
              <Ionicons name="refresh" size={14} color={colors.textPrimary} />
              <Text style={styles.newButtonText}>Nueva conversación</Text>
            </Pressable>
          )}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

function ErrorNotice({ error, onRetry, onDismiss }: { error: ChatError; onRetry: () => void; onDismiss: () => void }) {
  if (error.kind === "unavailable") {
    return (
      <View style={styles.unavailable}>
        <Ionicons name="construct-outline" size={28} color={colors.textSecondary} />
        <Text style={styles.unavailableTitle}>El asistente aún no está disponible</Text>
        <Text style={styles.unavailableText}>
          Estamos terminando de configurarlo. Mientras tanto puedes consultar tus puntos y cupones en las demás secciones de
          la app.
        </Text>
        <View style={styles.unavailableActions}>
          <Pressable onPress={onRetry} style={styles.primaryButton} accessibilityRole="button">
            <Text style={styles.primaryButtonText}>Reintentar</Text>
          </Pressable>
          <Pressable onPress={onDismiss} style={styles.outlineButton} accessibilityRole="button">
            <Text style={styles.outlineButtonText}>Cerrar</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const rate = error.kind === "rate_limited";
  return (
    <View style={[styles.banner, rate ? styles.bannerWarning : styles.bannerDanger]} accessibilityRole="alert">
      <Ionicons
        name={rate ? "time-outline" : "alert-circle-outline"}
        size={18}
        color={rate ? colors.secondaryDark : colors.danger}
      />
      <Text style={[styles.bannerText, { color: rate ? colors.secondaryDark : colors.danger }]}>{error.message}</Text>
      <View style={styles.bannerActions}>
        <Pressable onPress={onRetry} accessibilityRole="button">
          <Text style={[styles.bannerAction, { color: rate ? colors.secondaryDark : colors.danger }]}>Reintentar</Text>
        </Pressable>
        <Pressable onPress={onDismiss} accessibilityRole="button">
          <Text style={[styles.bannerAction, styles.bannerDismiss]}>Cerrar</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  headerText: { flex: 1 },
  title: { ...typography.h1, color: colors.textPrimary },
  subtitle: { ...typography.caption, color: colors.textSecondary, marginTop: spacing.xs },
  newButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    borderRadius: radius.full,
    paddingHorizontal: spacing.sm + spacing.xs,
    paddingVertical: spacing.xs,
  },
  newButtonText: { ...typography.label, color: colors.textPrimary },
  dimmed: { opacity: 0.5 },

  messages: { flex: 1 },
  messagesContent: { padding: spacing.md, gap: spacing.md },
  messagesContentEmpty: { flexGrow: 1, justifyContent: "center" },

  emptyState: { alignItems: "center", paddingHorizontal: spacing.sm },
  emptyIcon: {
    width: 48,
    height: 48,
    borderRadius: radius.full,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyTitle: { ...typography.h2, color: colors.textPrimary, marginTop: spacing.md },
  emptyText: { ...typography.caption, color: colors.textSecondary, textAlign: "center", marginTop: spacing.xs },
  suggestions: { width: "100%", gap: spacing.sm, marginTop: spacing.lg },
  suggestion: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + spacing.xs,
  },
  suggestionText: { ...typography.caption, fontWeight: "600", color: colors.textPrimary },

  userRow: { alignItems: "flex-end" },
  assistantRow: { alignItems: "flex-start" },
  bubble: { borderRadius: radius.lg, paddingHorizontal: spacing.md, paddingVertical: spacing.sm + 2 },
  userBubble: { maxWidth: "85%", backgroundColor: colors.primary, borderBottomRightRadius: radius.sm / 2 },
  userText: { ...typography.body, color: colors.textOnPrimary },
  assistantBubble: {
    maxWidth: "92%",
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderBottomLeftRadius: radius.sm / 2,
  },
  assistantText: { ...typography.body, color: colors.textPrimary, lineHeight: 22 },
  meta: { ...typography.caption, fontSize: 11, color: colors.textMuted, marginTop: spacing.xs, paddingHorizontal: spacing.xs },
  loadingBubble: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  loadingText: { ...typography.caption, color: colors.textSecondary },

  unavailable: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.lg,
  },
  unavailableTitle: { ...typography.h2, fontSize: 16, color: colors.textPrimary, marginTop: spacing.sm, textAlign: "center" },
  unavailableText: { ...typography.caption, color: colors.textSecondary, marginTop: spacing.xs, textAlign: "center" },
  unavailableActions: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.md },
  primaryButton: {
    backgroundColor: colors.primary,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  primaryButtonText: { ...typography.label, color: colors.textOnPrimary },
  outlineButton: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  outlineButtonText: { ...typography.label, color: colors.textPrimary },

  banner: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + spacing.xs,
  },
  bannerWarning: { borderColor: colors.secondary },
  bannerDanger: { borderColor: colors.danger },
  bannerText: { ...typography.caption, flex: 1, minWidth: 160 },
  bannerActions: { flexDirection: "row", gap: spacing.md },
  bannerAction: { ...typography.label },
  bannerDismiss: { color: colors.textSecondary },

  composer: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
  },
  inputRow: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm },
  input: {
    ...typography.body,
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm + 4,
    paddingBottom: spacing.sm + 4,
    color: colors.textPrimary,
  },
  sendButton: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    marginTop: spacing.xs,
    minHeight: 28,
  },
  disclaimer: { ...typography.caption, fontSize: 11, color: colors.textMuted, flexShrink: 1 },
});
