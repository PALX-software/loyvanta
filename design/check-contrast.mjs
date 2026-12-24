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

// Alias web (mp-*) resueltos a su color, y mezcla de un color al 15 % sobre blanco
// (clases como bg-mp-gold/15).
const aliasPath = Object.values(tokens).find((v) => v && typeof v === "object" && "mp-gold-dark" in v)
  ?? Object.values(tokens).flatMap((v) => (v && typeof v === "object" ? Object.values(v) : []))
    .find((v) => v && typeof v === "object" && "mp-gold-dark" in v);
for (const [alias, key] of Object.entries(aliasPath ?? {})) c[alias] = c[key];
const mix = (hex, alpha, base = "#FFFFFF") =>
  "#" + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * alpha + parseInt(base.slice(i, i + 2), 16) * (1 - alpha))
    .toString(16).padStart(2, "0")).join("");
c["mp-gold/15"] = mix(c["mp-gold"], 0.15);

// [texto, fondo, mínimo, dónde se usa]
const pairs = [
  ["secondary", "primary", 4.5, "acentos sobre tarjetas verdes (MembershipCard, Home, Wallet, Profile, Login)"],
  ["primary", "secondary", 4.5, "Badge, chips del directorio"],
  ["primary", "gold", 4.5, "píldora de nivel GOLD"],
  ["primary", "silver", 4.5, "píldora de nivel SILVER"],
  ["primary", "platinum", 4.5, "píldora de nivel PLATINUM"],
  ["textMuted", "primary", 4.5, "texto tenue sobre tarjetas verdes"],
  ["textOnPrimary", "primary", 4.5, "texto sobre primary"],
  ["textPrimary", "surface", 4.5, "texto principal"],
  ["textSecondary", "surface", 4.5, "texto secundario"],
  ["onSecondaryContainer", "secondaryContainer", 4.5, "chips ámbar de la landing"],
  ["onSurfaceVariant", "surfaceContainerLow", 4.5, "texto de apoyo de la landing"],
  ["onSurfaceVariant", "surfaceContainerLowest", 4.5, "notas de precios y ayudas del formulario de contacto"],
  ["error", "surfaceContainerLowest", 4.5, "errores y estado del formulario de contacto"],
  ["onPrimaryContainer", "primary", 4.5, "precio y notas del plan destacado"],
  ["primary", "surfaceVariant", 4.5, "insignia «Administración» del Plan Plaza"],
  // Componentes no textuales (WCAG 1.4.11): mínimo 3:1.
  ["outline", "surfaceContainerLowest", 3, "borde de los campos del formulario de contacto"],
  ["primary", "surfaceContainerLowest", 3, "anillo de foco de la landing sobre fondo claro"],
  ["primary", "surfaceContainerLow", 3, "anillo de foco de la landing sobre secciones grises"],
  ["onPrimary", "primary", 3, "anillo de foco claro dentro de la tarjeta oscura del Plan Pro"],
  ["mp-gold-dark", "surface", 4.5, "text-mp-gold-dark en dashboards web"],
  ["mp-gold-dark", "mp-gold/15", 4.5, "SessionNotice y avisos (text-mp-gold-dark sobre bg-mp-gold/15)"],
  ["mp-navy", "surface", 4.5, "texto mp-navy en la web"],
  ["mp-navy", "mp-gold", 4.5, "botones dorados de la web"],
  // Portal web del socio.
  ["onPrimaryContainer", "primary", 4.5, "«Socio desde» y textos de apoyo sobre las tarjetas verdes"],
  ["onSurfaceVariant", "background", 4.5, "textos de apoyo sobre el fondo de los portales"],
  ["onSurfaceVariant", "surfaceContainer", 4.5, "filtros al pasar el cursor"],
  ["onSecondaryContainer", "secondaryContainer", 4.5, "píldora de nivel e insignias de puntos"],
  ["primary", "surfaceContainerLowest", 4.5, "enlaces y puntos ganados"],
  ["success", "surfaceContainerLowest", 4.5, "canje confirmado en el diálogo de cupones"],
  ["onErrorContainer", "errorContainer", 4.5, "aviso de error del asistente"],
  ["onSurfaceVariant", "surfaceVariant", 4.5, "saldo y nivel en la tarjeta de compra registrada"],
  ["secondaryContainer", "primaryContainer", 3, "barra de progreso de nivel"],
  ["primary", "surfaceContainerHighest", 3, "barra de progreso de recompensas"],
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
