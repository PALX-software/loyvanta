import { isAxiosError } from "axios";
import React, { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { api, isNoResponse, serverMessage } from "../api/client";
import { notify } from "../lib/dialogs";
import { colors, spacing, text } from "../theme";
import { Button, Card, Field, Notice, TextLink } from "./ui";

const UNKNOWN = "No pudimos confirmar si tu cuenta se eliminó. Cierra sesión e intenta entrar: si ya no puedes, se eliminó.";

/** Baja de la cuenta de socio, con su contraseña. */
export default function CloseAccount({ onClosed }: { onClosed: () => Promise<void> }) {
  // Un intento quedó sin confirmar: si el siguiente encuentra la sesión cerrada, se explica.
  const unconfirmed = useRef(false);
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function dismiss() {
    setOpen(false);
    setPassword("");
    setError(null);
  }

  async function submit() {
    if (pending) return;
    if (!password) {
      setError("Escribe tu contraseña para confirmar.");
      return;
    }
    setError(null);
    setPending(true);
    try {
      await api.delete("/member/account", { data: { password } });
    } catch (e) {
      // La sesión ya no existe y esta pantalla se cierra.
      if (unconfirmed.current && isAxiosError(e) && e.response?.status === 401) {
        notify("Tu sesión se cerró", "Intenta entrar de nuevo: si ya no puedes, tu cuenta se eliminó.");
        return;
      }
      const reason = isNoResponse(e) ? null : serverMessage(e);
      if (!reason) unconfirmed.current = true;
      setError(reason ?? UNKNOWN);
      setPending(false);
      return;
    }
    await onClosed();
    notify("Tu cuenta se eliminó", "Borramos tus datos de esta plaza. Puedes registrarte otra vez cuando quieras y empezar de cero.");
  }

  if (!open) return <TextLink label="Eliminar mi cuenta" onPress={() => setOpen(true)} />;

  return (
    <Card style={styles.card}>
      <Text style={styles.title} accessibilityRole="header">¿Eliminar tu cuenta?</Text>
      <Text style={styles.body}>
        Borramos tu nombre, tu correo, tu código de socio y tus conversaciones con el Asistente. Pierdes tus puntos y tus cupones sin usar, y no se puede deshacer.
      </Text>
      <Text style={styles.body}>Tus compras se conservan sin tu nombre ni tu correo, para los totales de la plaza.</Text>
      <Field
        label="Escribe tu contraseña para confirmar"
        password
        value={password}
        onChangeText={setPassword}
        editable={!pending}
        autoCapitalize="none"
        autoComplete="current-password"
        textContentType="password"
      />
      {error ? <Notice message={error} /> : null}
      <View style={styles.actions}>
        <Button label="Conservar mi cuenta" onPress={dismiss} disabled={pending} />
        <Button label="Sí, eliminar" variant="outline" onPress={submit} loading={pending} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.md },
  title: { ...text.headlineMd, color: colors.onSurface },
  body: { ...text.bodyMd, color: colors.onSurfaceVariant },
  actions: { gap: spacing.sm },
});
