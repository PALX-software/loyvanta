// Los valores viven en design/tokens.json (ver design/README.md).
import { tier } from "./tokens";

export const tierLabels: Record<string, string> = Object.fromEntries(
  Object.entries(tier).map(([key, value]) => [key, value.label]),
);

/** Nombre del nivel sin «Nivel» («Gold»), para textos como «NIVEL GOLD» o «Socio Gold». */
export function tierName(tierKey: string): string {
  return tierLabels[tierKey]?.replace(/^Nivel /, "") ?? tierKey;
}

export const tierColors: Record<string, string> = Object.fromEntries(
  Object.entries(tier).map(([key, value]) => [key, value.color]),
);

/** Tipo de cupón (valor de la API) como se muestra al socio. */
export const couponTypeLabels: Record<string, string> = {
  DISCOUNT: "Descuento",
  CASHBACK: "Bonificación",
  PERK: "Beneficio",
};
