import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { api } from "../api/client";
import { PublicPlaza } from "../api/types";
import { getSavedPlaza } from "../lib/plazaStorage";
import { colors, radius, spacing, text } from "../theme";
import { Notice, SectionError } from "./ui";

const plazaLabel = (p: PublicPlaza) => (p.city ? `${p.name} · ${p.city}` : p.name);

interface Props {
  value: string | null;
  onChange: (slug: string) => void;
}

/**
 * Lista de plazas activas (GET /public/plazas). Preselecciona la última plaza usada en este
 * teléfono o, si solo hay una, esa.
 */
export default function PlazaPicker({ value, onChange }: Props) {
  const [plazas, setPlazas] = useState<PublicPlaza[] | null>(null);
  const [failed, setFailed] = useState(false);
  // The plaza remembered on this phone is no longer listed (suspended or removed).
  const [unavailable, setUnavailable] = useState(false);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const [{ data }, saved] = await Promise.all([api.get<PublicPlaza[]>("/public/plazas"), getSavedPlaza()]);
      setPlazas(data);
      // If the remembered plaza is gone, say so and let the person choose: no other plaza is
      // preselected, even when there is only one.
      const gone = !!saved && !data.some((p) => p.slug === saved);
      setUnavailable(gone);
      const preferred = gone ? undefined : data.find((p) => p.slug === saved) ?? (data.length === 1 ? data[0] : undefined);
      if (preferred && !value) onChange(preferred.slug);
    } catch {
      setFailed(true);
    }
    // Solo al montar: `value` y `onChange` no deben volver a pedir la lista.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const current = plazas?.find((p) => p.slug === value);
  const hint = "Tu cuenta y tus puntos son de la plaza donde te registras.";

  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>Plaza</Text>
      {failed ? (
        <SectionError message="No pudimos cargar las plazas." onRetry={load} />
      ) : !plazas ? (
        <ActivityIndicator color={colors.primary} style={styles.loading} accessibilityLabel="Cargando las plazas" />
      ) : plazas.length === 0 ? (
        <Text style={styles.hint} accessibilityLiveRegion="polite">Todavía no hay plazas disponibles.</Text>
      ) : (
        <>
          <Pressable
            onPress={() => setOpen((o) => !o)}
            accessibilityRole="button"
            accessibilityLabel={`Plaza: ${current ? plazaLabel(current) : "sin elegir"}`}
            accessibilityHint={hint}
            accessibilityState={{ expanded: open }}
            style={[styles.select, open && styles.selectOpen]}
          >
            <Text style={[styles.selectText, !current && styles.placeholder]}>{current ? plazaLabel(current) : "Elige tu plaza"}</Text>
            <Ionicons name={open ? "chevron-up" : "chevron-down"} size={20} color={colors.onSurfaceVariant} />
          </Pressable>
          {open && (
            <View style={styles.list} accessibilityRole="radiogroup" accessibilityLabel="Plazas">
              {plazas.map((p, i) => {
                const selected = p.slug === value;
                return (
                  <Pressable
                    key={p.slug}
                    onPress={() => {
                      setUnavailable(false);
                      setOpen(false);
                      onChange(p.slug);
                    }}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    accessibilityLabel={plazaLabel(p)}
                    style={[styles.option, i > 0 && styles.divider, selected && styles.optionSelected]}
                  >
                    <Text style={styles.optionText}>{plazaLabel(p)}</Text>
                    {selected && <Ionicons name="checkmark" size={20} color={colors.primary} />}
                  </Pressable>
                );
              })}
            </View>
          )}
        </>
      )}
      {unavailable ? (
        <Notice message="La plaza que elegiste ya no está disponible. Elige otra o comunícate con la administración de tu plaza." />
      ) : null}
      <Text style={styles.hint}>{hint}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs },
  label: { ...text.labelLg, color: colors.onSurface },
  loading: { alignSelf: "flex-start", minHeight: 48 },
  select: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.outline,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceContainerLowest,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  selectOpen: { borderColor: colors.primary },
  selectText: { ...text.bodyLg, flex: 1, color: colors.onSurface },
  placeholder: { color: colors.onSurfaceVariant },
  list: { borderWidth: 1, borderColor: colors.outlineVariant, borderRadius: radius.md, overflow: "hidden", backgroundColor: colors.surfaceContainerLowest },
  option: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  optionSelected: { backgroundColor: colors.surfaceVariant },
  divider: { borderTopWidth: 1, borderTopColor: colors.outlineVariant },
  optionText: { ...text.bodyLg, flex: 1, color: colors.onSurface },
  hint: { ...text.bodySm, color: colors.onSurfaceVariant },
});
