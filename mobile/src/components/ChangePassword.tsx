import React, { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { api, isNoResponse, serverMessage } from "../api/client";
import { newPasswordError } from "../lib/authValidation";
import { notify } from "../lib/dialogs";
import { setToken } from "../lib/tokenStorage";
import { colors, spacing, text } from "../theme";
import { Button, Card, Field, Notice, TextLink } from "./ui";

const UNKNOWN = "No pudimos confirmar si tu contraseña cambió. Cierra sesión e intenta entrar con la nueva.";

/** Cambio de contraseña del socio: cierra sus sesiones en otros dispositivos. */
export default function ChangePassword() {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function dismiss() {
    setOpen(false);
    setCurrent("");
    setNext("");
    setConfirm("");
    setError(null);
  }

  async function submit() {
    if (pending) return;
    const invalid = newPasswordError(current, next, confirm);
    setError(invalid);
    if (invalid) return;
    setPending(true);
    try {
      const { data } = await api.post<{ token: string }>("/auth/password", { currentPassword: current, newPassword: next });
      await setToken(data.token);
      dismiss();
      notify("Cambiaste tu contraseña", "Cerramos tu sesión en los demás dispositivos.");
    } catch (e) {
      setError(isNoResponse(e) ? UNKNOWN : serverMessage(e) ?? UNKNOWN);
    } finally {
      setPending(false);
    }
  }

  if (!open) return <TextLink label="Cambiar contraseña" onPress={() => setOpen(true)} />;

  const field = { password: true, editable: !pending, autoCapitalize: "none" } as const;
  return (
    <Card style={styles.card}>
      <Text style={styles.title} accessibilityRole="header">Cambiar contraseña</Text>
      <Text style={styles.body}>Al cambiarla se cierra tu sesión en los demás dispositivos.</Text>
      <Field label="Contraseña actual" {...field} value={current} onChangeText={setCurrent} autoComplete="current-password" textContentType="password" />
      <Field label="Contraseña nueva" hint="Mínimo 8 caracteres." {...field} value={next} onChangeText={setNext} autoComplete="new-password" textContentType="newPassword" />
      <Field label="Confirma la contraseña nueva" {...field} value={confirm} onChangeText={setConfirm} autoComplete="new-password" textContentType="newPassword" />
      {error ? <Notice message={error} /> : null}
      <Button label="Guardar contraseña" onPress={submit} loading={pending} />
      <Button label="Volver" variant="outline" onPress={dismiss} disabled={pending} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.md },
  title: { ...text.headlineMd, color: colors.onSurface },
  body: { ...text.bodyMd, color: colors.onSurfaceVariant },
});
