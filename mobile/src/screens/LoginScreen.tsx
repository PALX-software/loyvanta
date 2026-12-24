import { NativeStackScreenProps } from "@react-navigation/native-stack";
import React, { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { serverMessage } from "../api/client";
import AuthLayout from "../components/AuthLayout";
import PlazaPicker from "../components/PlazaPicker";
import { Button, Field, Notice } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { loginError } from "../lib/authValidation";
import { AuthStackParamList } from "../navigation/types";
import { colors, spacing, text } from "../theme";

type Props = NativeStackScreenProps<AuthStackParamList, "Login">;

export default function LoginScreen({ navigation }: Props) {
  const { login, signedOutReason } = useAuth();
  const [plazaSlug, setPlazaSlug] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleLogin() {
    if (loading) return;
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
    <AuthLayout headline="Tu cuenta de socio, siempre contigo">
      <View>
        <Text style={styles.title} accessibilityRole="header">Mi membresía</Text>
        <Text style={styles.subtitle}>Accede a tus puntos, cupones y recompensas.</Text>
      </View>

      {signedOutReason && !error ? <Notice message={signedOutReason} /> : null}

      <PlazaPicker value={plazaSlug} onChange={setPlazaSlug} hint="Tu cuenta y tus puntos son de la plaza donde te registraste." />
      <Field
        label="Correo electrónico"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        textContentType="username"
        keyboardType="email-address"
        placeholder="tucorreo@ejemplo.com"
      />
      <Field
        label="Contraseña"
        password
        value={password}
        onChangeText={setPassword}
        autoCapitalize="none"
        autoComplete="current-password"
        textContentType="password"
        onSubmitEditing={handleLogin}
        returnKeyType="go"
      />

      {error ? <Notice message={error} /> : null}

      <Button label="Ingresar" onPress={handleLogin} loading={loading} />
      <View style={styles.divider} />
      <Button label="Crear cuenta gratis" variant="outline" onPress={() => navigation.navigate("Register")} />
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  title: { ...text.headlineMd, color: colors.onSurface },
  subtitle: { ...text.bodyMd, color: colors.onSurfaceVariant, marginTop: spacing.xs },
  divider: { height: 1, backgroundColor: colors.outlineVariant },
});
