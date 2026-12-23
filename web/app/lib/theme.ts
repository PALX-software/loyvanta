// Los valores viven en design/tokens.json (ver design/README.md).
import { tier } from "./tokens";

export const tierLabels: Record<string, string> = Object.fromEntries(
  Object.entries(tier).map(([key, value]) => [key, value.label]),
);

export const tierColors: Record<string, string> = Object.fromEntries(
  Object.entries(tier).map(([key, value]) => [key, value.color]),
);

/** Tipo de cupón (valor de la API) como se muestra al socio. */
export const couponTypeLabels: Record<string, string> = {
  DISCOUNT: "Descuento",
  CASHBACK: "Bonificación",
  PERK: "Beneficio",
};
