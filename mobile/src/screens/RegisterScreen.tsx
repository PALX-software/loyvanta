import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { isAxiosError } from "axios";
import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { serverMessage } from "../api/client";
import AuthLayout from "../components/AuthLayout";
import MemberNotice, { PublishedNotice } from "../components/MemberNotice";
import PlazaPicker from "../components/PlazaPicker";
import { Button, Field, Notice, TextLink } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { noticeError, registerError } from "../lib/authValidation";
import { AuthStackParamList } from "../navigation/types";

type Props = NativeStackScreenProps<AuthStackParamList, "Register">;

export default function RegisterScreen({ navigation }: Props) {
  const { register } = useAuth();
  const [name, setName] = useState("");
  const [plazaSlug, setPlazaSlug] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [notice, setNotice] = useState<PublishedNotice | null>(null);
  const [noticeLoad, setNoticeLoad] = useState(0);
  const [adult, setAdult] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleRegister() {
    if (loading) return;
    const invalid = plazaSlug
      ? registerError(name, email, password) ?? noticeError(notice, adult)
      : "Elige tu plaza.";
    if (invalid) {
      setError(invalid);
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await register(plazaSlug as string, name.trim(), email.trim(), password, notice?.version ? { noticeVersion: notice.version, adult } : undefined);
    } catch (e) {
      if (isAxiosError(e) && e.response?.data?.code === "NOTICE_REQUIRED") {
        // Se publicó o cambió con esta pantalla abierta: se carga otra vez sin perder lo escrito.
        setNotice(null);
        setAdult(false);
        setNoticeLoad((n) => n + 1);
        setError("El aviso de privacidad cambió. Léelo y confirma de nuevo para crear tu cuenta.");
        return;
      }
      // `serverMessage` solo devuelve textos: un cuerpo con objeto (p. ej. errores de zod) no llega a <Text>.
      setError(serverMessage(e) ?? "No se pudo crear la cuenta. Intenta de nuevo.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout headline="Hazte socio de tu plaza y acumula puntos">
      <PlazaPicker value={plazaSlug} onChange={setPlazaSlug} hint="Tu cuenta y tus puntos son de la plaza donde te registras." />
      <Field label="Nombre completo" value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" textContentType="name" />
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
        hint="Mínimo 6 caracteres"
        password
        value={password}
        onChangeText={setPassword}
        autoCapitalize="none"
        autoComplete="new-password"
        textContentType="newPassword"
        onSubmitEditing={handleRegister}
        returnKeyType="go"
      />

      <MemberNotice key={noticeLoad} notice={notice} onLoad={setNotice} adult={adult} onAdultChange={setAdult} />

      {error ? <Notice message={error} /> : null}

      <Button label="Crear cuenta" onPress={handleRegister} loading={loading} />
      <View style={styles.centered}>
        <TextLink label="¿Ya tienes cuenta? Inicia sesión" onPress={() => navigation.navigate("Login")} />
      </View>
    </AuthLayout>
  );
}

const styles = StyleSheet.create({ centered: { alignItems: "center" } });
