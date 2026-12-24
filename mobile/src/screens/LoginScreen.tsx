import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { LinearGradient } from "expo-linear-gradient";
import React, { useState } from "react";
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
import { serverMessage } from "../api/client";
import PlazaPicker from "../components/PlazaPicker";
import { useAuth } from "../context/AuthContext";
import { loginError } from "../lib/authValidation";
import { AuthStackParamList } from "../navigation/types";
import { colors, radius, spacing, typography } from "../theme";

type Props = NativeStackScreenProps<AuthStackParamList, "Login">;

export default function LoginScreen({ navigation }: Props) {
  const { login, signedOutReason } = useAuth();
  const [plazaSlug, setPlazaSlug] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleLogin() {
    const invalid = plazaSlug ? loginError(email, password) : "Elige tu plaza.";
    if (invalid) {
      setError(invalid);
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await login(plazaSlug as string, email.trim(), password);
    } catch (e) {
      // `serverMessage` solo devuelve textos: un cuerpo con objeto (p. ej. errores de zod) no llega a <Text>.
      setError(serverMessage(e) ?? "No se pudo iniciar sesión. Intenta de nuevo.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <LinearGradient colors={[colors.primaryDark, colors.primary]} style={styles.screen}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.brand}>
            <View style={styles.badge}>
              <Text style={styles.badgeText}>★</Text>
            </View>
            <Text style={styles.logo}>
              Loy<Text style={{ color: colors.secondary }}>vanta</Text>
            </Text>
            <Text style={styles.tagline}>Tu cuenta de socio, siempre contigo</Text>
          </View>

          <View style={styles.form}>
            <Text style={styles.formTitle}>Bienvenido de nuevo</Text>

            {signedOutReason && !error ? (
              <Text style={styles.notice} accessibilityRole="alert" accessibilityLiveRegion="polite">
                {signedOutReason}
              </Text>
            ) : null}

            <PlazaPicker value={plazaSlug} onChange={setPlazaSlug} />

            <Text style={styles.label}>CORREO ELECTRÓNICO</Text>
            <TextInput
              style={styles.input}
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              placeholder="tucorreo@ejemplo.com"
              placeholderTextColor={colors.textMuted}
            />

            <Text style={styles.label}>CONTRASEÑA</Text>
            <TextInput
              style={styles.input}
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              placeholder="••••••••"
              placeholderTextColor={colors.textMuted}
            />

            {error && (
              <Text style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="polite">
                {error}
              </Text>
            )}

            <Pressable style={styles.button} onPress={handleLogin} disabled={loading}>
              {loading ? (
                <ActivityIndicator color={colors.textOnPrimary} />
              ) : (
                <Text style={styles.buttonText}>Iniciar sesión</Text>
              )}
            </Pressable>

            <Pressable onPress={() => navigation.navigate("Register")} style={styles.linkWrap}>
              <Text style={styles.link}>
                ¿No tienes cuenta? <Text style={styles.linkStrong}>Regístrate</Text>
              </Text>
            </Pressable>
            <Text style={styles.audience}>
              Esta app es para socios y no tiene costo. Si tienes un local o administras la plaza, entra desde el sitio web de Loyvanta.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: "center", padding: spacing.lg },
  brand: { alignItems: "center", marginBottom: spacing.xl },
  badge: {
    width: 44,
    height: 44,
    borderRadius: radius.full,
    backgroundColor: "rgba(234,179,8,0.15)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: spacing.sm,
  },
  badgeText: { color: colors.secondary, fontSize: 18 },
  logo: { fontSize: 34, fontWeight: "800", color: colors.textOnPrimary, letterSpacing: 0.5 },
  tagline: { ...typography.body, color: colors.textMuted, marginTop: spacing.xs, textAlign: "center" },
  form: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
  },
  formTitle: { ...typography.h1, color: colors.textPrimary, marginBottom: spacing.sm },
  label: { ...typography.label, color: colors.textSecondary, marginBottom: spacing.xs, marginTop: spacing.md, letterSpacing: 0.5 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    fontSize: 15,
    color: colors.textPrimary,
  },
  audience: { color: colors.textSecondary, marginTop: spacing.md, fontSize: 13, lineHeight: 18, textAlign: "center" },
  error: { color: colors.danger, marginTop: spacing.md, fontSize: 13 },
  notice: {
    color: colors.danger,
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: radius.sm,
    padding: spacing.sm,
    marginTop: spacing.sm,
    fontSize: 13,
    fontWeight: "600",
  },
  button: {
    backgroundColor: colors.primary,
    borderRadius: radius.sm,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: spacing.lg,
  },
  buttonText: { color: colors.textOnPrimary, fontWeight: "700", fontSize: 15 },
  linkWrap: { alignItems: "center", marginTop: spacing.md },
  link: { color: colors.textSecondary, fontSize: 13 },
  linkStrong: { color: colors.tertiary, fontWeight: "700" },
});
