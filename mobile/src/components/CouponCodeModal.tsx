import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, Modal, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import QRCode from "react-native-qrcode-svg";
import { api, isNoResponse, isUnauthorized, serverMessage } from "../api/client";
import { CouponCode, CouponState, WalletCoupon } from "../api/types";
import { colors, radius, spacing, text } from "../theme";
import { Button, Notice } from "./ui";

type State =
  | { step: "loading" }
  | { step: "code"; code: string; until: number }
  | { step: "expired"; until: number }
  | { step: "used"; store: string | null }
  | { step: "error"; message: string; retry: boolean };

const POLL_MS = 3000;
/** The store may read it just as it expires; after that there is no point in asking. */
const POLL_AFTER_MS = 60_000;

function clock(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Código de un solo uso de un cupón. Lo gasta el local al leerlo, no el socio. */
export default function CouponCodeModal({ coupon, onClose }: { coupon: WalletCoupon; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<State>({ step: "loading" });
  const [now, setNow] = useState(() => Date.now());
  const alive = useRef(true);
  const path = `/coupons/${encodeURIComponent(coupon.id)}`;

  const load = useCallback(async () => {
    setState({ step: "loading" });
    try {
      const { data } = await api.post<CouponCode>(`${path}/code`);
      if (!alive.current) return;
      setNow(Date.now());
      setState({ step: "code", code: data.code, until: Date.now() + data.expiresInSeconds * 1000 });
    } catch (err) {
      if (!alive.current || isUnauthorized(err)) return;
      const status = (err as { response?: { status?: number } }).response?.status;
      const refused = status === 400 || status === 404;
      const message = refused && !isNoResponse(err) ? serverMessage(err) : null;
      setState({ step: "error", retry: !refused, message: message ?? "No pudimos mostrar el código. Revisa tu conexión e intenta de nuevo." });
    }
  }, [path]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => { alive.current = false; };
  }, [load]);

  const until = state.step === "code" ? state.until : null;
  useEffect(() => {
    if (until === null) return;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= until) setState({ step: "expired", until });
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);

  // Se pregunta hasta que el local lo lee, también justo después de vencer.
  const pollUntil = state.step === "code" || state.step === "expired" ? state.until + POLL_AFTER_MS : null;
  useEffect(() => {
    if (pollUntil === null) return;
    let busy = false;
    const timer = setInterval(async () => {
      if (busy || AppState.currentState === "background") return;
      busy = true;
      // Back from the background it asks at least once before stopping.
      const final = Date.now() > pollUntil;
      try {
        const { data } = await api.get<CouponState>(path);
        if (final) clearInterval(timer);
        if (alive.current && data.status === "REDEEMED") setState({ step: "used", store: data.store });
      } catch {
        // Sin conexión un momento: se vuelve a preguntar.
      } finally {
        busy = false;
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [pollUntil, path]);

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.lg }]}
      >
        <Text style={styles.title} accessibilityRole="header">{coupon.title}</Text>
        <Text style={styles.muted}>{coupon.store ?? "Toda la plaza"}{coupon.value ? ` · ${coupon.value}` : ""}</Text>

        {state.step === "loading" ? <ActivityIndicator accessible color={colors.primary} accessibilityLabel="Preparando tu código" /> : null}
        {state.step === "code" ? (
          <>
            <Text style={styles.body}>Muéstralo en caja. El local lo lee y el cupón queda usado.</Text>
            <View style={styles.qr} accessible accessibilityRole="image" accessibilityLabel={`Código QR del cupón ${state.code}`}>
              <QRCode value={state.code} size={208} backgroundColor="#FFFFFF" color="#000000" />
            </View>
            <Text style={styles.code} selectable>{state.code}</Text>
            <Text style={styles.muted}>Vale una sola vez. Vence en {clock(state.until - now)}</Text>
          </>
        ) : null}
        {state.step === "expired" ? (
          <Text style={styles.body} accessibilityLiveRegion="polite">El código venció. Muestra otro cuando estés en caja: tu cupón no se gasta por eso.</Text>
        ) : null}
        {state.step === "used" ? (
          <Text style={styles.used} accessibilityLiveRegion="assertive">Cupón usado{state.store ? ` en ${state.store}` : ""}.</Text>
        ) : null}
        {state.step === "error" ? <Notice message={state.message} /> : null}

        <View style={styles.actions}>
          {state.step === "expired" ? <Button label="Mostrar otro código" onPress={() => void load()} /> : null}
          {state.step === "error" && state.retry ? <Button label="Reintentar" onPress={() => void load()} /> : null}
          <Button label={state.step === "used" ? "Listo" : "Cerrar"} variant={state.step === "used" ? "primary" : "outline"} onPress={onClose} />
        </View>
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, width: "100%", maxWidth: 480, alignSelf: "center", justifyContent: "center", paddingHorizontal: spacing.md, gap: spacing.md },
  title: { ...text.headlineMd, color: colors.onSurface, textAlign: "center" },
  body: { ...text.bodyLg, color: colors.onSurface, textAlign: "center" },
  muted: { ...text.bodyMd, color: colors.onSurfaceVariant, textAlign: "center" },
  used: { ...text.titleMd, color: colors.primary, textAlign: "center" },
  qr: { alignSelf: "center", backgroundColor: "#FFFFFF", padding: spacing.md, borderRadius: radius.lg },
  code: { ...text.headlineLg, color: colors.onSurface, textAlign: "center", letterSpacing: 6 },
  actions: { gap: spacing.sm, marginTop: spacing.sm },
});
