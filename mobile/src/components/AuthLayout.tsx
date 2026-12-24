import { Ionicons } from "@expo/vector-icons";
import { StatusBar } from "expo-status-bar";
import React from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, radius, spacing, text } from "../theme";
import { Card } from "./ui";

/** Marco del acceso y del registro: cabecera verde con el logotipo y la tarjeta encima. */
export default function AuthLayout({ headline, children }: { headline: string; children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.top, { paddingTop: insets.top }]}>
      <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <StatusBar style="light" />
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + spacing.lg }} keyboardShouldPersistTaps="handled" bounces={false}>
          <View style={styles.header}>
            <View style={styles.width}>
              <View style={styles.brand}>
                <View style={styles.logo}>
                  <Ionicons name="storefront-outline" size={20} color={colors.onPrimaryContainer} />
                </View>
                <Text style={styles.brandName}>Loyvanta</Text>
              </View>
              <Text style={styles.headline}>{headline}</Text>
            </View>
          </View>
          <View style={[styles.width, styles.body]}>
            <Card style={styles.card}>{children}</Card>
            <Text style={styles.audience}>
              Esta app es para socios y no tiene costo. Si tienes un local o administras la plaza, entra desde el sitio web de Loyvanta.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  // Verde fijo detrás del reloj, también al desplazar el formulario.
  top: { flex: 1, backgroundColor: colors.primary },
  screen: { flex: 1, backgroundColor: colors.background },
  header: { backgroundColor: colors.primary, paddingHorizontal: spacing.lg, paddingTop: spacing.xl, paddingBottom: spacing.xl * 2 },
  width: { width: "100%", maxWidth: 480, alignSelf: "center" },
  brand: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  logo: { width: 36, height: 36, borderRadius: radius.md, backgroundColor: colors.primaryContainer, alignItems: "center", justifyContent: "center" },
  brandName: { ...text.titleLg, fontFamily: text.headlineSm.fontFamily, color: colors.onPrimary },
  headline: { ...text.headlineLgMobile, color: colors.onPrimary, marginTop: spacing.lg },
  body: { marginTop: -spacing.xl, paddingHorizontal: spacing.md, gap: spacing.md },
  card: { padding: spacing.lg, gap: spacing.md },
  audience: { ...text.bodyMd, color: colors.onSurfaceVariant, textAlign: "center", paddingHorizontal: spacing.md },
});
