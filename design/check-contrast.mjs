// Regresión de contraste: pares texto/fondo que usan las pantallas existentes (móvil y web).
// Falla si un cambio de tokens deja alguno por debajo del mínimo indicado.
// Uso: node design/check-contrast.mjs
import { readFileSync } from "node:fs";

const tokens = JSON.parse(readFileSync(new URL("./tokens.json", import.meta.url), "utf8"));
const c = tokens.color;

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ratio = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

// [texto, fondo, mínimo, dónde se usa]
const pairs = [
  ["secondary", "primary", 4.5, "acentos sobre tarjetas verdes (MembershipCard, Home, Wallet, Profile, Login)"],
  ["primary", "secondary", 4.5, "Badge, botón Elite, chips del directorio"],
  ["primary", "gold", 4.5, "píldora de nivel GOLD"],
  ["primary", "silver", 4.5, "píldora de nivel SILVER"],
  ["primary", "platinum", 4.5, "píldora de nivel PLATINUM"],
  ["textMuted", "primary", 4.5, "texto tenue sobre tarjetas verdes"],
  ["textOnPrimary", "primary", 4.5, "texto sobre primary"],
  ["textPrimary", "surface", 4.5, "texto principal"],
  ["textSecondary", "surface", 4.5, "texto secundario"],
  ["onSecondaryContainer", "secondaryContainer", 4.5, "chips ámbar de la landing"],
  ["onSurfaceVariant", "surfaceContainerLow", 4.5, "texto de apoyo de la landing"],
];

let failed = 0;
for (const [fg, bg, min, where] of pairs) {
  const r = ratio(c[fg], c[bg]);
  const ok = r >= min;
  if (!ok) failed++;
  console.log(`${ok ? "ok " : "FALLA"} ${fg} sobre ${bg}: ${r.toFixed(2)} (mín ${min}) — ${where}`);
}
if (failed) {
  console.error(`check-contrast: ${failed} par(es) por debajo del mínimo.`);
  process.exit(1);
}
