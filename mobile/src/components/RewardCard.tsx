import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { Reward } from "../api/types";
import { longDate, pts } from "../lib/format";
import { colors, spacing, text } from "../theme";
import { Button, Card, ProgressBar } from "./ui";

interface Props {
  reward: Reward;
  points: number;
  onClaim: () => void;
  claiming: boolean;
  disabled: boolean;
}

/** Recompensa que se obtiene con puntos, o cuánto falta para alcanzarla. */
export default function RewardCard({ reward, points, onClaim, claiming, disabled }: Props) {
  const affordable = points >= reward.pointsCost;
  const cost = pts(reward.pointsCost);
  return (
    <Card style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.store}>{reward.store ?? "Toda la plaza"}</Text>
        <View style={styles.cost}>
          {!affordable && <Ionicons name="lock-closed-outline" size={16} color={colors.onSurfaceVariant} />}
          <Text style={[styles.costText, !affordable && styles.muted]}>{cost}</Text>
        </View>
      </View>
      <Text style={styles.title}>{reward.title}</Text>
      {reward.value ? <Text style={styles.value}>{reward.value}</Text> : null}
      {reward.description ? <Text style={styles.description}>{reward.description}</Text> : null}
      <Text style={styles.meta}>Vence el {longDate(reward.expiresAt)}</Text>
      {affordable ? (
        <Button
          label={`Obtener por ${cost}`}
          accessibilityLabel={`Obtener ${reward.title} por ${cost}`}
          onPress={onClaim}
          loading={claiming}
          disabled={disabled}
          style={styles.action}
        />
      ) : (
        <View style={styles.locked}>
          <ProgressBar label={`Progreso para ${reward.title}`} value={points} max={reward.pointsCost} />
          <Text style={styles.meta}>Te faltan {pts(reward.pointsCost - points)}</Text>
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.xs },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  store: { ...text.labelMd, color: colors.onSurfaceVariant, flexShrink: 1 },
  cost: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  costText: { ...text.monoMd, color: colors.primary },
  muted: { color: colors.onSurfaceVariant },
  title: { ...text.titleMd, color: colors.onSurface },
  value: { ...text.labelMd, color: colors.primary },
  description: { ...text.bodyMd, color: colors.onSurfaceVariant },
  meta: { ...text.bodySm, color: colors.onSurfaceVariant },
  action: { marginTop: spacing.sm },
  locked: { gap: spacing.xs, marginTop: spacing.sm },
});
