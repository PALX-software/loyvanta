import { Ionicons } from "@expo/vector-icons";
import { isAxiosError } from "axios";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { api } from "../api/client";
import { notify } from "../lib/dialogs";
import { colors, spacing, text } from "../theme";
import { SectionError, TextLink } from "./ui";

/** Aviso de privacidad para socios vigente. `version` null: todavía no se publica ninguno. */
export type PublishedNotice = { version: string | null; url: string | null };

/** El aviso vigente, o version null si no se ha publicado. */
export async function fetchNotice(): Promise<PublishedNotice> {
  try {
    return (await api.get<PublishedNotice>("/public/member-notice")).data;
  } catch (e) {
    // Una API anterior al aviso no tiene esta ruta: se registra como antes.
    if (isAxiosError(e) && e.response?.status === 404) return { version: null, url: null };
    throw e;
  }
}

export function NoticeLink({ url }: { url: string }) {
  return (
    <TextLink
      label="Aviso de privacidad para socios"
      onPress={() => Linking.openURL(url).catch(() => notify("No pudimos abrir el aviso", `Ábrelo en tu navegador: ${url}`))}
    />
  );
}

interface Props {
  notice: PublishedNotice | null;
  onLoad: (notice: PublishedNotice) => void;
  adult: boolean;
  onAdultChange: (adult: boolean) => void;
}

/** En el registro: enlace al aviso vigente y confirmación de edad. No muestra nada si no hay aviso publicado. */
export default function MemberNotice({ notice, onLoad, adult, onAdultChange }: Props) {
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      onLoad(await fetchNotice());
    } catch {
      setFailed(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (failed) return <SectionError message="No pudimos cargar el aviso de privacidad." onRetry={load} />;
  if (!notice) return <ActivityIndicator accessible color={colors.primary} accessibilityLabel="Cargando el aviso de privacidad" />;
  if (!notice.version) return null;

  const { url } = notice;
  return (
    <View style={styles.wrap}>
      <Pressable
        onPress={() => onAdultChange(!adult)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: adult }}
        accessibilityLabel="Tengo 18 años o más."
        style={styles.check}
      >
        <Ionicons name={adult ? "checkbox" : "square-outline"} size={24} color={adult ? colors.primary : colors.onSurfaceVariant} />
        <Text style={styles.checkText}>Tengo 18 años o más.</Text>
      </Pressable>
      <Text style={styles.body}>Usamos tus datos para darte tu cuenta y registrar tus puntos. Lee el aviso de privacidad antes de crearla.</Text>
      {url ? <NoticeLink url={url} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  check: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 48 },
  checkText: { ...text.bodyMd, color: colors.onSurface, flex: 1 },
  body: { ...text.bodyMd, color: colors.onSurfaceVariant },
});
