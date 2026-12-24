// Los valores viven en design/tokens.json (ver design/README.md).
import { color, radius as radiusTokens, spacing as spacingTokens, textFamily, tier, typography } from "./tokens";

export const colors = color;

export const tierLabels: Record<string, string> = Object.fromEntries(
  Object.entries(tier).map(([key, value]) => [key, value.label]),
);

/** Nombre del nivel sin «Nivel» («Gold»), para textos como «NIVEL GOLD» o «Socio Gold». */
export function tierName(tierKey: string): string {
  return tierLabels[tierKey]?.replace(/^Nivel /, "") ?? tierKey;
}

export const spacing = spacingTokens;

export const radius = radiusTokens;

// Cada peso es una familia cargada en `fonts.ts`: con `fontWeight` Android engrosaría la letra otra vez.
const FAMILIES = {
  display: { "400": "Fraunces_600SemiBold", "500": "Fraunces_600SemiBold", "600": "Fraunces_600SemiBold", "700": "Fraunces_700Bold" },
  body: { "400": "PlusJakartaSans_400Regular", "500": "PlusJakartaSans_600SemiBold", "600": "PlusJakartaSans_600SemiBold", "700": "PlusJakartaSans_700Bold" },
  mono: { "400": "JetBrainsMono_500Medium", "500": "JetBrainsMono_500Medium", "600": "JetBrainsMono_500Medium", "700": "JetBrainsMono_500Medium" },
};

type TextKey = keyof typeof textFamily;

/** Estilos de texto con su tipografía oficial. */
export const text = Object.fromEntries(
  (Object.keys(textFamily) as TextKey[]).map((key) => {
    const { fontWeight, ...size } = typography[key];
    return [key, { ...size, fontFamily: FAMILIES[textFamily[key]][fontWeight] }];
  }),
) as Record<TextKey, { fontSize: number; lineHeight: number; letterSpacing: number; fontFamily: string }>;

export const boldFamily = FAMILIES.body["700"];
