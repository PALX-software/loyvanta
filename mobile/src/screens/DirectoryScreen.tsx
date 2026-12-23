import { useFocusEffect } from "@react-navigation/native";
import { LinearGradient } from "expo-linear-gradient";
import * as Location from "expo-location";
import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { api } from "../api/client";
import { Store } from "../api/types";
import { colors, radius, spacing, typography } from "../theme";

const CARD_GRADIENTS: [string, string][] = [
  [colors.primary, colors.primaryDark],
  ["#78350F", "#451A03"],
  ["#312E81", "#1E1B4B"],
  ["#164E63", "#083344"],
];

function formatDistance(meters: number | null) {
  if (meters == null) return null;
  if (meters < 1000) return `${meters} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export default function DirectoryScreen() {
  const [stores, setStores] = useState<Store[]>([]);
  const [categories, setCategories] = useState<string[]>(["Todos"]);
  const [selected, setSelected] = useState("Todos");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);

  const load = useCallback((category: string, position: { lat: number; lng: number } | null) => {
    setLoading(true);
    const params = new URLSearchParams();
    if (category !== "Todos") params.set("category", category);
    if (position) {
      params.set("lat", String(position.lat));
      params.set("lng", String(position.lng));
    }
    const query = params.toString();
    api
      .get<Store[]>(`/stores${query ? `?${query}` : ""}`)
      .then((res) => setStores(res.data))
      .finally(() => setLoading(false));
  }, []);

  useFocusEffect(
    useCallback(() => {
      api.get<string[]>("/stores/categories").then((res) => setCategories(res.data));

      let active = true;
      Location.getForegroundPermissionsAsync().then(async ({ status }) => {
        let position: { lat: number; lng: number } | null = null;
        if (status === "granted") {
          try {
            const loc = await Location.getLastKnownPositionAsync();
            if (loc) position = { lat: loc.coords.latitude, lng: loc.coords.longitude };
          } catch {
            position = null;
          }
        }
        if (!active) return;
        setCoords(position);
        load(selected, position);
      });
      return () => {
        active = false;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
  );

  function selectCategory(cat: string) {
    setSelected(cat);
    load(cat, coords);
  }

  const filtered = search
    ? stores.filter((s) => s.name.toLowerCase().includes(search.toLowerCase()))
    : stores;

  return (
    <View style={styles.screen}>
      <View style={styles.searchRow}>
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Buscar comercios o beneficios"
          placeholderTextColor={colors.textMuted}
          style={styles.searchInput}
        />
      </View>

      <FlatList
        data={categories}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyExtractor={(c) => c}
        contentContainerStyle={styles.chipsRow}
        renderItem={({ item }) => (
          <Pressable
            style={[styles.chip, selected === item && styles.chipActive]}
            onPress={() => selectCategory(item)}
          >
            <Text style={[styles.chipText, selected === item && styles.chipTextActive]}>{item.toUpperCase()}</Text>
          </Pressable>
        )}
      />

      <View style={styles.headerRow}>
        <Text style={styles.title}>Directorio</Text>
        <Pressable style={styles.mapButton}>
          <Text style={styles.mapButtonText}>🗺 VER MAPA</Text>
        </Pressable>
      </View>

      {loading ? (
        <ActivityIndicator color={colors.primary} style={{ marginTop: spacing.lg }} />
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(s) => s.id}
          contentContainerStyle={styles.list}
          renderItem={({ item, index }) => (
            <View style={styles.card}>
              <LinearGradient colors={CARD_GRADIENTS[index % CARD_GRADIENTS.length]} style={styles.cardImage}>
                <Text style={styles.cardImageInitial}>{item.name.charAt(0)}</Text>
              </LinearGradient>
              {item.pointsPerUnit > 1 && (
                <View style={styles.multiplierBadge}>
                  <Text style={styles.multiplierBadgeText}>★ GANA {item.pointsPerUnit}x</Text>
                </View>
              )}
              <View style={styles.cardBody}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardCategory}>{item.category.toUpperCase()}</Text>
                  <Text style={styles.cardName}>{item.name}</Text>
                  <Text style={styles.cardMeta}>
                    {item.location ?? "Ubicación no disponible"}
                    {formatDistance(item.distanceMeters) ? ` · ${formatDistance(item.distanceMeters)}` : ""}
                  </Text>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Text style={styles.gana}>GANA</Text>
                  <Text style={styles.ganaValue}>{item.pointsPerUnit}x</Text>
                  <Text style={styles.ganaCaption}>en puntos</Text>
                </View>
              </View>
            </View>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, paddingTop: spacing.md },
  searchRow: { paddingHorizontal: spacing.md, marginBottom: spacing.sm },
  searchInput: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.textPrimary,
  },
  chipsRow: { paddingHorizontal: spacing.md, gap: spacing.sm, paddingBottom: spacing.sm },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: spacing.sm,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 11, fontWeight: "700", color: colors.textSecondary },
  chipTextActive: { color: colors.textOnPrimary },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: spacing.md,
    marginTop: spacing.sm,
  },
  title: { ...typography.h1, color: colors.textPrimary },
  mapButton: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  mapButtonText: { fontSize: 11, fontWeight: "700", color: colors.textPrimary },
  list: { padding: spacing.md },
  card: {
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    marginBottom: spacing.md,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.border,
  },
  cardImage: { width: "100%", height: 140, alignItems: "center", justifyContent: "center" },
  cardImageInitial: { fontSize: 32, fontWeight: "800", color: "rgba(255,255,255,0.5)" },
  multiplierBadge: {
    position: "absolute",
    top: spacing.sm,
    right: spacing.sm,
    backgroundColor: colors.secondary,
    borderRadius: radius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  multiplierBadgeText: { fontSize: 10, fontWeight: "700", color: colors.primary },
  cardBody: { flexDirection: "row", padding: spacing.md },
  cardCategory: { fontSize: 10, fontWeight: "700", color: colors.secondaryDark, letterSpacing: 0.5 },
  cardName: { fontSize: 15, fontWeight: "700", color: colors.textPrimary, marginTop: 2 },
  cardMeta: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  gana: { fontSize: 10, fontWeight: "700", color: colors.textPrimary },
  ganaValue: { fontSize: 18, fontWeight: "800", color: colors.textPrimary },
  ganaCaption: { fontSize: 10, color: colors.textMuted },
});
