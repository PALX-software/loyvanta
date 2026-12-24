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
import { registerError } from "../lib/authValidation";
import { AuthStackParamList } from "../navigation/types";
import { colors, radius, spacing, typography } from "../theme";

type Props = NativeStackScreenProps<AuthStackParamList, "Register">;

export default function RegisterScreen({ navigation }: Props) {
  const { register } = useAuth();
  const [name, setName] = useState("");
  const [plazaSlug, setPlazaSlug] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleRegister() {
    const invalid = plazaSlug ? registerError(name, email, password) : "Elige tu plaza.";
    if (invalid) {
      setError(invalid);
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await register(plazaSlug as string, name.trim(), email.trim(), password);
    } catch (e) {
      // `serverMessage` solo devuelve textos: un cuerpo con objeto (p. ej. errores de zod) no llega a <Text>.
      setError(serverMessage(e) ?? "No se pudo crear la cuenta. Intenta de nuevo.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <LinearGradient colors={[colors.primaryDark, colors.primary]} style={styles.screen}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.brand}>
            <Text style={styles.logo}>
              Loy<Text style={{ color: colors.secondary }}>vanta</Text>
            </Text>
            <Text style={styles.tagline}>Hazte socio de tu plaza y acumula puntos</Text>
          </View>

          <View style={styles.form}>
            <PlazaPicker value={plazaSlug} onChange={setPlazaSlug} />

            <Text style={styles.label}>NOMBRE COMPLETO</Text>
            <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="Tu nombre" placeholderTextColor={colors.textMuted} />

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
              placeholder="Mínimo 6 caracteres"
              placeholderTextColor={colors.textMuted}
            />

            {error && <Text style={styles.error}>{error}</Text>}

            <Pressable style={styles.button} onPress={handleRegister} disabled={loading}>
              {loading ? (
                <ActivityIndicator color={colors.textOnPrimary} />
              ) : (
                <Text style={styles.buttonText}>Crear cuenta</Text>
              )}
            </Pressable>

            <Pressable onPress={() => navigation.navigate("Login")} style={styles.linkWrap}>
              <Text style={styles.link}>
                ¿Ya tienes cuenta? <Text style={styles.linkStrong}>Inicia sesión</Text>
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
  logo: { fontSize: 30, fontWeight: "800", color: colors.textOnPrimary, letterSpacing: 0.5 },
  tagline: { ...typography.body, color: colors.textMuted, marginTop: spacing.xs, textAlign: "center" },
  form: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg },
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
