// Los valores viven en design/tokens.json (ver design/README.md).
import { color, radius as radiusTokens, spacing as spacingTokens, tier, typography as typographyTokens } from "./tokens";

export const colors = color;

export const tierColors: Record<string, string> = Object.fromEntries(
  Object.entries(tier).map(([key, value]) => [key, value.color]),
);

export const tierLabels: Record<string, string> = Object.fromEntries(
  Object.entries(tier).map(([key, value]) => [key, value.label]),
);

/** Nombre del nivel sin «Nivel» («Gold»), para textos como «NIVEL GOLD» o «Socio Gold». */
export function tierName(tierKey: string): string {
  return tierLabels[tierKey]?.replace(/^Nivel /, "") ?? tierKey;
}

export const spacing = spacingTokens;

export const radius = radiusTokens;

export const typography = typographyTokens;
