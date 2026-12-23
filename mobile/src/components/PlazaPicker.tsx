import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { api } from "../api/client";
import { PublicPlaza } from "../api/types";
import { getSavedPlaza } from "../lib/plazaStorage";
import { colors, radius, spacing, typography } from "../theme";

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

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const [{ data }, saved] = await Promise.all([api.get<PublicPlaza[]>("/public/plazas"), getSavedPlaza()]);
      setPlazas(data);
      const preferred = data.find((p) => p.slug === saved) ?? (data.length === 1 ? data[0] : undefined);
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

  return (
    <View>
      <Text style={styles.label}>PLAZA</Text>
      {failed ? (
        <Pressable onPress={load} accessibilityRole="button">
          <Text style={styles.error}>No pudimos cargar las plazas. Toca para reintentar.</Text>
        </Pressable>
      ) : !plazas ? (
        <ActivityIndicator color={colors.primary} style={{ alignSelf: "flex-start" }} />
      ) : (
        <View style={styles.list} accessibilityRole="radiogroup">
          {plazas.map((p) => {
            const selected = p.slug === value;
            return (
              <Pressable
                key={p.slug}
                onPress={() => onChange(p.slug)}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                accessibilityLabel={p.city ? `${p.name}, ${p.city}` : p.name}
                style={[styles.option, selected && styles.optionSelected]}
              >
                <Text style={[styles.optionText, selected && styles.optionTextSelected]}>{p.name}</Text>
                {p.city ? <Text style={[styles.city, selected && styles.optionTextSelected]}>{p.city}</Text> : null}
              </Pressable>
            );
          })}
        </View>
      )}
      <Text style={styles.hint}>Tu cuenta y tus puntos son de la plaza donde te registras.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { ...typography.label, color: colors.textSecondary, marginBottom: spacing.xs, marginTop: spacing.md, letterSpacing: 0.5 },
  list: { gap: spacing.xs },
  option: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  optionSelected: { borderColor: colors.primary, backgroundColor: colors.primary },
  optionText: { fontSize: 15, fontWeight: "600", color: colors.textPrimary },
  optionTextSelected: { color: colors.textOnPrimary },
  city: { fontSize: 12, color: colors.textSecondary },
  hint: { fontSize: 12, color: colors.textSecondary, marginTop: spacing.xs },
  error: { color: colors.danger, fontSize: 13 },
});
