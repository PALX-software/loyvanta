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
import { useAuth } from "../context/AuthContext";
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
import { Button, Card, PageHeader, TextLink } from "../components/ui";
import { useAssistantConsent } from "../lib/assistantConsent";
import { colors, radius, spacing, text as type } from "../theme";

const SUGGESTIONS = [
  "¿Cuántos puntos me faltan para el siguiente nivel?",
  "¿Cómo gano y canjeo puntos?",
  "¿Mis puntos vencen?",
];

export default function AssistantScreen() {
  const { user } = useAuth();
  const consent = useAssistantConsent(user?.id ?? "");
  if (consent.accepted) return <AssistantChat />;
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.consent}>
      <PageHeader title="Asistente" />
      {consent.accepted === false ? (
        <Card style={styles.consentCard}>
          <Text style={styles.unavailableTitle} accessibilityRole="header">Antes de empezar</Text>
          <Text style={styles.unavailableText}>
            Las respuestas del Asistente se generan de forma automática. Para responderte, enviamos a un proveedor externo en
            Estados Unidos tus preguntas y los datos de tu cuenta que hagan falta, como puntos, nivel, movimientos o cupones.
          </Text>
          <Text style={styles.unavailableText}>
            No escribas datos sensibles ni de otras personas. Puedes usar el resto de la app sin usar el Asistente.
          </Text>
          <Button label="Aceptar y continuar" onPress={consent.accept} />
        </Card>
      ) : null}
    </ScrollView>
  );
}

function AssistantChat() {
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
      style={styles.screen}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      // The navigator already leaves the top inset above this view; without it iOS pads short.
      keyboardVerticalOffset={insets.top}
    >
      <View style={styles.header}>
        <PageHeader
          title="Asistente"
          action={empty ? null : <TextLink label="Nueva conversación" onPress={reset} disabled={loading} />}
        />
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
              <Ionicons name="chatbubble-ellipses-outline" size={22} color={colors.primary} />
            </View>
            <Text style={styles.emptyTitle}>¿En qué te ayudo hoy?</Text>
            <Text style={styles.emptyText}>
              Pregunta sobre tus puntos, tu nivel, tus cupones o el programa. Prueba con alguna de estas:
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
              <Text style={styles.loadingText}>Consultando datos…</Text>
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
            placeholder="Escribe tu pregunta…"
            placeholderTextColor={colors.onSurfaceVariant}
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
        <Text style={styles.disclaimer}>Las respuestas pueden contener errores.</Text>
      </View>
    </KeyboardAvoidingView>
  );
}

function ErrorNotice({ error, onRetry, onDismiss }: { error: ChatError; onRetry: () => void; onDismiss: () => void }) {
  if (error.kind === "unavailable") {
    return (
      <Card style={styles.unavailable}>
        <Text style={styles.unavailableTitle} accessibilityRole="alert">El asistente aún no está disponible</Text>
        <Text style={styles.unavailableText}>
          Estamos terminando de configurarlo. Mientras tanto puedes consultar tus puntos y cupones en las demás secciones de
          la app.
        </Text>
        <Button label="Reintentar" onPress={onRetry} />
        <Button label="Cerrar" variant="outline" onPress={onDismiss} />
      </Card>
    );
  }

  const rate = error.kind === "rate_limited";
  return (
    <View style={[styles.banner, rate ? styles.bannerWarning : styles.bannerDanger]}>
      <Text
        style={[styles.bannerText, { color: rate ? colors.onSecondaryContainer : colors.onErrorContainer }]}
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
      >
        {error.message}
      </Text>
      <View style={styles.bannerActions}>
        <TextLink label="Reintentar" onPress={onRetry} />
        <TextLink label="Cerrar" accessibilityLabel="Cerrar aviso" onPress={onDismiss} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: spacing.sm },
  dimmed: { opacity: 0.5 },

  messages: { flex: 1 },
  messagesContent: { width: "100%", maxWidth: 640, alignSelf: "center", padding: spacing.md, gap: spacing.md },
  messagesContentEmpty: { flexGrow: 1, justifyContent: "center" },

  consent: { width: "100%", maxWidth: 640, alignSelf: "center", padding: spacing.md, gap: spacing.md },
  consentCard: { gap: spacing.md },

  emptyState: { alignItems: "center" },
  emptyIcon: { width: 48, height: 48, borderRadius: radius.full, backgroundColor: colors.surfaceVariant, alignItems: "center", justifyContent: "center" },
  emptyTitle: { ...type.headlineMd, color: colors.onSurface, marginTop: spacing.md, textAlign: "center" },
  emptyText: { ...type.bodyMd, color: colors.onSurfaceVariant, textAlign: "center", marginTop: spacing.xs },
  suggestions: { width: "100%", gap: spacing.sm, marginTop: spacing.lg },
  suggestion: {
    minHeight: 48,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.gutterMd,
  },
  suggestionText: { ...type.labelLg, color: colors.onSurface },

  userRow: { alignItems: "flex-end" },
  assistantRow: { alignItems: "flex-start" },
  bubble: { borderRadius: radius.lg, paddingHorizontal: spacing.md, paddingVertical: spacing.gutterMd },
  userBubble: { maxWidth: "85%", backgroundColor: colors.primary },
  userText: { ...type.bodyLg, color: colors.onPrimary },
  assistantBubble: { maxWidth: "92%", backgroundColor: colors.surfaceContainerLowest, borderWidth: 1, borderColor: colors.outlineVariant },
  assistantText: { ...type.bodyLg, color: colors.onSurface },
  meta: { ...type.bodySm, color: colors.onSurfaceVariant, marginTop: spacing.xs, paddingHorizontal: spacing.xs },
  loadingBubble: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  loadingText: { ...type.bodyMd, color: colors.onSurfaceVariant },

  unavailable: { gap: spacing.gutterMd },
  unavailableTitle: { ...type.titleMd, color: colors.onSurface },
  unavailableText: { ...type.bodyMd, color: colors.onSurfaceVariant },

  banner: { borderRadius: radius.md, paddingHorizontal: spacing.md, paddingTop: spacing.gutterMd },
  bannerWarning: { backgroundColor: colors.secondaryContainer },
  bannerDanger: { backgroundColor: colors.errorContainer },
  bannerText: { ...type.bodyMd },
  bannerActions: { flexDirection: "row", gap: spacing.lg },

  composer: {
    width: "100%",
    maxWidth: 640,
    alignSelf: "center",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
  },
  inputRow: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    maxHeight: 120,
    borderWidth: 1,
    borderColor: colors.outline,
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.gutterMd,
    fontFamily: type.bodyLg.fontFamily,
    fontSize: type.bodyLg.fontSize,
    color: colors.onSurface,
  },
  sendButton: { width: 48, height: 48, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  disclaimer: { ...type.bodySm, color: colors.onSurfaceVariant, textAlign: "center" },
});
