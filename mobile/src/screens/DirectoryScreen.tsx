import { useFocusEffect } from "@react-navigation/native";
import * as Location from "expo-location";
import React, { useCallback, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { api } from "../api/client";
import { Store } from "../api/types";
import { Card, EmptyText, Field, PageHeader, Pill, SectionError } from "../components/ui";
import { StoreLogo } from "../components/StoreLogo";
import { useAuth } from "../context/AuthContext";
import { distance } from "../lib/format";
import { withDistance } from "../lib/geo";
import { multiplierBadge } from "../lib/multiplier";
import { colors, radius, spacing, text } from "../theme";

type Position = { latitude: number; longitude: number };

const ALL = "Todos";

/** Última ubicación conocida, solo si la persona ya dio permiso: aquí no se pide. */
async function lastPosition(): Promise<Position | null> {
  try {
    const { status } = await Location.getForegroundPermissionsAsync();
    if (status !== "granted") return null;
    const loc = await Location.getLastKnownPositionAsync();
    return loc ? { latitude: loc.coords.latitude, longitude: loc.coords.longitude } : null;
  } catch {
    return null;
  }
}

export default function DirectoryScreen() {
  const { user } = useAuth();
  const [stores, setStores] = useState<Store[] | null>(null);
  const [selected, setSelected] = useState(ALL);
  const [search, setSearch] = useState("");
  const [failed, setFailed] = useState(false);
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setFailed(false);
    const position = await lastPosition();
    try {
      const { data } = await api.get<Store[]>("/stores");
      if (seq === loadSeq.current) setStores(position ? withDistance(data, position) : data);
    } catch {
      if (seq === loadSeq.current) setFailed(true);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const all = stores ?? [];
  const categories = [ALL, ...new Set(all.map((s) => s.category))];
  // Una categoría que dejó de existir al recargar no debe ocultar todo el directorio.
  const category = categories.includes(selected) ? selected : ALL;
  const query = search.trim().toLowerCase();
  const filtered = all.filter((s) => (category === ALL || s.category === category) && (!query || s.name.toLowerCase().includes(query)));

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.content}
      data={filtered}
      keyExtractor={(s) => s.id}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View style={styles.header}>
          <PageHeader title="Directorio de locales" subtitle={user?.plaza?.name} />
          <Field label="Buscar locales" value={search} onChangeText={setSearch} placeholder="Nombre del local" autoCorrect={false} returnKeyType="search" />
          {stores && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
              {categories.map((c) => (
                <Pressable
                  key={c}
                  onPress={() => setSelected(c)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: c === category }}
                  style={[styles.chip, c === category && styles.chipActive]}
                >
                  <Text style={[styles.chipText, c === category && styles.chipTextActive]}>{c}</Text>
                </Pressable>
              ))}
            </ScrollView>
          )}
          {failed ? <SectionError message="No pudimos cargar los locales." onRetry={load} /> : null}
          {!stores && !failed ? <ActivityIndicator accessible color={colors.primary} accessibilityLabel="Cargando los locales" /> : null}
        </View>
      }
      ListEmptyComponent={stores ? <EmptyText>{all.length === 0 ? "Todavía no hay locales participantes." : "No encontramos locales con ese filtro."}</EmptyText> : null}
      renderItem={({ item }) => (
        <Card style={styles.card}>
          <StoreLogo name={item.name} logoUrl={item.logoUrl} load={stores} />
          <View style={styles.info}>
            <Text style={styles.name}>{item.name}</Text>
            <Text style={styles.meta}>{[item.category, item.location, distance(item.distanceMeters)].filter(Boolean).join(" · ")}</Text>
            {item.tagline ? <Text style={styles.tagline}>{item.tagline}</Text> : null}
            {item.perks?.length ? <Text style={styles.meta}>{item.perks.join(" · ")}</Text> : null}
            {multiplierBadge(item.pointsPerUnit) && (
              <View style={styles.badge}>
                <Pill label={multiplierBadge(item.pointsPerUnit) as string} />
              </View>
            )}
          </View>
        </Card>
      )}
    />
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { width: "100%", maxWidth: 640, alignSelf: "center", padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.gutterMd },
  header: { gap: spacing.md, marginBottom: spacing.xs },
  chips: { gap: spacing.sm },
  chip: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    backgroundColor: colors.surfaceContainerLowest,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { ...text.labelLg, color: colors.onSurfaceVariant },
  chipTextActive: { color: colors.onPrimary },
  card: { flexDirection: "row", alignItems: "center", gap: spacing.gutterMd },
  info: { flex: 1 },
  name: { ...text.titleMd, color: colors.onSurface },
  meta: { ...text.bodySm, color: colors.onSurfaceVariant, marginTop: 2 },
  tagline: { ...text.bodyMd, color: colors.onSurface, marginTop: spacing.xs },
  badge: { marginTop: spacing.sm },
});
