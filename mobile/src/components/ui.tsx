import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Platform,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  View,
  ViewStyle,
} from "react-native";
import { colors, radius, spacing, text } from "../theme";

/* Piezas compartidas de la app, equivalentes a web/app/components/portal/styles.ts. */

export type IconName = keyof typeof Ionicons.glyphMap;

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

/** Título grande de cada pantalla, con la plaza u otra línea debajo y una acción opcional. */
export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string | null; action?: React.ReactNode }) {
  return (
    <View style={styles.pageHeader}>
      <View style={styles.flex}>
        <Text style={styles.pageTitle} accessibilityRole="header">{title}</Text>
        {subtitle ? <Text style={styles.pageSubtitle}>{subtitle}</Text> : null}
      </View>
      {action}
    </View>
  );
}

export function SectionHeader({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={styles.sectionTitle} accessibilityRole="header">{title}</Text>
      {action}
    </View>
  );
}

interface ButtonProps {
  label: string;
  onPress: () => void;
  /** `inverse`: blanco, para la tarjeta verde. */
  variant?: "primary" | "outline" | "inverse";
  icon?: IconName;
  disabled?: boolean;
  /** Muestra el indicador y bloquea el botón. */
  loading?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

export function Button({ label, onPress, variant = "primary", icon, disabled = false, loading = false, accessibilityLabel, style }: ButtonProps) {
  const color = variant === "primary" ? colors.onPrimary : variant === "outline" ? colors.onSurface : colors.primary;
  const blocked = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={blocked}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: blocked, busy: loading }}
      style={({ pressed }) => [styles.button, styles[variant], blocked && styles.disabled, pressed && styles.pressed, style]}
    >
      {loading ? <ActivityIndicator color={color} /> : icon ? <Ionicons name={icon} size={20} color={color} /> : null}
      {!loading && <Text style={[styles.buttonText, { color }]}>{label}</Text>}
    </Pressable>
  );
}

export function TextLink({ label, onPress, disabled, accessibilityLabel }: { label: string; onPress: () => void; disabled?: boolean; accessibilityLabel?: string }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      style={({ pressed }) => [styles.link, (pressed || disabled) && styles.pressed]}
    >
      <Text style={styles.linkText}>{label}</Text>
    </Pressable>
  );
}

export function Pill({ label }: { label: string }) {
  return (
    <View style={styles.pill}>
      <Text style={styles.pillText}>{label}</Text>
    </View>
  );
}

/** Inicial en un círculo: locales y personas. */
export function Initial({ name, size = 44, strong = false }: { name: string; size?: number; strong?: boolean }) {
  return (
    <View
      style={[styles.initial, { width: size, height: size }, strong && styles.initialStrong]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Text style={[styles.initialText, strong && styles.initialTextStrong]}>{name.trim().charAt(0).toUpperCase()}</Text>
    </View>
  );
}

export function ProgressBar({ label, value, max, onPrimary = false }: { label: string; value: number; max: number; onPrimary?: boolean }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(pct) }}
      style={[styles.track, onPrimary && styles.trackOnPrimary]}
    >
      <View style={[styles.fill, onPrimary && styles.fillOnPrimary, { width: `${pct}%` }]} />
    </View>
  );
}

/** Campo con su etiqueta. Con `password` agrega el botón para ver lo escrito. */
export function Field({ label, hint, password = false, ...input }: { label: string; hint?: string; password?: boolean } & Omit<TextInputProps, "style">) {
  const [visible, setVisible] = useState(false);
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={[styles.inputBox, focused && styles.inputFocused]}>
        <TextInput
          placeholderTextColor={colors.onSurfaceVariant}
          accessibilityLabel={label}
          accessibilityHint={hint}
          {...input}
          secureTextEntry={password && !visible}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={styles.input}
        />
        {password && (
          <Pressable
            onPress={() => setVisible((v) => !v)}
            accessibilityRole="button"
            accessibilityLabel={visible ? "Ocultar contraseña" : "Mostrar contraseña"}
            style={styles.eye}
          >
            <Ionicons name={visible ? "eye-off-outline" : "eye-outline"} size={20} color={colors.onSurfaceVariant} />
          </Pressable>
        )}
      </View>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

/** iOS no tiene regiones vivas: hay que anunciar el aviso al aparecer. */
function useAnnounce(message: string) {
  useEffect(() => {
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(message);
  }, [message]);
}

/** Aviso de error de un formulario o de una sesión cerrada; se anuncia al aparecer. */
export function Notice({ message }: { message: string }) {
  useAnnounce(message);
  return (
    <Text style={styles.notice} accessibilityRole="alert" accessibilityLiveRegion="polite">
      {message}
    </Text>
  );
}

export function EmptyText({ children }: { children: string }) {
  return <Text style={styles.empty}>{children}</Text>;
}

function ScreenError({ message }: { message: string }) {
  useAnnounce(message);
  return <Text style={styles.errorText} accessibilityRole="alert">{message}</Text>;
}

/** Carga o error con reintento, a pantalla completa. */
export function ScreenState({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  return (
    <View style={styles.center}>
      {error ? (
        <>
          <ScreenError message={error} />
          <Button label="Reintentar" onPress={onRetry} />
        </>
      ) : (
        <ActivityIndicator accessible color={colors.primary} size="large" accessibilityLabel="Cargando" />
      )}
    </View>
  );
}

/** Error de una sección que no impide usar el resto de la pantalla. */
export function SectionError({ message, onRetry }: { message: string; onRetry: () => void }) {
  useAnnounce(message);
  return (
    <View style={styles.sectionError}>
      <Text style={[styles.empty, styles.flex]} accessibilityRole="alert" accessibilityLiveRegion="polite">{message}</Text>
      <TextLink label="Reintentar" onPress={onRetry} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: {
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    padding: spacing.md,
  },
  pageHeader: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  pageTitle: { ...text.headlineLgMobile, color: colors.onSurface },
  pageSubtitle: { ...text.bodyMd, color: colors.onSurfaceVariant, marginTop: 2 },
  sectionHeader: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", minHeight: 44, columnGap: spacing.md },
  sectionTitle: { ...text.headlineMd, color: colors.onSurface, flexShrink: 1 },
  button: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: "transparent",
    paddingHorizontal: spacing.gutterLg,
    paddingVertical: spacing.gutterMd,
  },
  primary: { backgroundColor: colors.primary },
  outline: { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.outline },
  inverse: { backgroundColor: colors.onPrimary },
  disabled: { opacity: 0.6 },
  pressed: { opacity: 0.7 },
  buttonText: { ...text.labelLg, textAlign: "center", flexShrink: 1 },
  link: { minHeight: 44, justifyContent: "center" },
  linkText: { ...text.labelLg, color: colors.primary },
  pill: { alignSelf: "flex-start", backgroundColor: colors.secondaryContainer, borderRadius: radius.full, paddingHorizontal: spacing.gutterMd, paddingVertical: spacing.xs },
  pillText: { ...text.labelMd, color: colors.onSecondaryContainer },
  initial: { borderRadius: radius.full, backgroundColor: colors.surfaceVariant, alignItems: "center", justifyContent: "center" },
  initialStrong: { backgroundColor: colors.primary },
  initialText: { ...text.titleLg, color: colors.primary },
  initialTextStrong: { color: colors.onPrimary },
  track: { height: 8, borderRadius: radius.full, backgroundColor: colors.surfaceContainerHighest, overflow: "hidden" },
  trackOnPrimary: { backgroundColor: colors.primaryContainer },
  fill: { height: 8, borderRadius: radius.full, backgroundColor: colors.primary },
  fillOnPrimary: { backgroundColor: colors.secondaryContainer },
  field: { gap: spacing.xs },
  fieldLabel: { ...text.labelLg, color: colors.onSurface },
  inputBox: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.outline,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceContainerLowest,
  },
  inputFocused: { borderColor: colors.primary, borderWidth: 2 },
  // Sin lineHeight: en iOS desalinea el texto de los campos.
  input: { flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: spacing.md, fontFamily: text.bodyLg.fontFamily, fontSize: text.bodyLg.fontSize, color: colors.onSurface },
  eye: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  hint: { ...text.bodySm, color: colors.onSurfaceVariant },
  notice: { ...text.bodyMd, color: colors.onErrorContainer, backgroundColor: colors.errorContainer, borderRadius: radius.md, padding: spacing.md, overflow: "hidden" },
  empty: { ...text.bodyMd, color: colors.onSurfaceVariant },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md, backgroundColor: colors.background, padding: spacing.lg },
  errorText: { ...text.bodyLg, color: colors.onSurfaceVariant, textAlign: "center" },
  sectionError: { flexDirection: "row", alignItems: "center", gap: spacing.md },
});
