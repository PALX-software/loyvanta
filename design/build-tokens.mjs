#!/usr/bin/env node
// Genera los tokens de web y móvil a partir de design/tokens.json.
// Uso:  node design/build-tokens.mjs           -> escribe los archivos generados
//       node design/build-tokens.mjs --check   -> falla si algún archivo está desactualizado
// Sin dependencias: solo Node (>= 18).

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const tokens = JSON.parse(readFileSync(join(here, "tokens.json"), "utf8"));

const HEADER = "Generado por design/build-tokens.mjs — NO editar a mano. Edita design/tokens.json y ejecuta `node design/build-tokens.mjs`.";

function fail(msg) {
  console.error(`build-tokens: ${msg}`);
  process.exit(1);
}

// ---------- Validación ----------
const HEX = /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/;
const color = tokens.color ?? fail("falta `color`");
const colorDark = tokens.colorDark ?? fail("falta `colorDark`");
for (const [set, values] of [["color", color], ["colorDark", colorDark]]) {
  for (const [k, v] of Object.entries(values)) {
    if (!HEX.test(v)) fail(`${set}.${k} no es un hex válido: ${v}`);
  }
}
{
  const light = Object.keys(color).join(",");
  const dark = Object.keys(colorDark).join(",");
  if (light !== dark) fail("`color` y `colorDark` deben tener las mismas claves en el mismo orden");
}
const resolveColor = (name, where) =>
  color[name] ?? fail(`${where} referencia un color inexistente: ${name}`);
for (const [k, v] of Object.entries(tokens.tier ?? {})) resolveColor(v.color, `tier.${k}.color`);
const aliases = tokens.web?.aliases ?? {};
for (const [k, v] of Object.entries(aliases)) resolveColor(v, `web.aliases.${k}`);
for (const group of ["spacing", "radius"]) {
  for (const [k, v] of Object.entries(tokens[group] ?? {})) {
    if (typeof v !== "number") fail(`${group}.${k} debe ser un número`);
  }
}
const fontFamily = tokens.fontFamily ?? {};
for (const [k, v] of Object.entries(tokens.typography ?? {})) {
  if (typeof v.fontSize !== "number") fail(`typography.${k}.fontSize debe ser un número`);
  if (typeof v.fontWeight !== "string") fail(`typography.${k}.fontWeight debe ser texto`);
  for (const f of ["lineHeight", "letterSpacing"]) {
    if (f in v && typeof v[f] !== "number") fail(`typography.${k}.${f} debe ser un número`);
  }
  if (v.family && !fontFamily[v.family]) fail(`typography.${k}.family referencia una fuente inexistente: ${v.family}`);
}
const motion = tokens.motion ?? { duration: {}, easing: {} };
for (const [k, v] of Object.entries(motion.duration ?? {})) {
  if (typeof v !== "number") fail(`motion.duration.${k} debe ser un número (ms)`);
}

const kebab = (s) => s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
const q = (s) => JSON.stringify(s);

// ---------- CSS (web) ----------
function colorVars(values, lines) {
  lines.push("  /* Alias usados por las páginas */");
  for (const [k, v] of Object.entries(aliases)) lines.push(`  --${k}: ${values[v].toLowerCase()};`);
  lines.push("", "  /* Tokens semánticos */");
  for (const [k, v] of Object.entries(values)) lines.push(`  --lv-color-${kebab(k)}: ${v.toLowerCase()};`);
  for (const [k, v] of Object.entries(tokens.tier ?? {}))
    lines.push(`  --lv-tier-${k.toLowerCase()}: ${values[v.color].toLowerCase()};`);
}

function buildCss() {
  const lines = [`/* ${HEADER} */`, "", ":root {", "  color-scheme: light;"];
  colorVars(color, lines);
  lines.push("");
  for (const [k, v] of Object.entries(tokens.spacing ?? {})) lines.push(`  --lv-space-${kebab(k)}: ${v}px;`);
  for (const [k, v] of Object.entries(tokens.radius ?? {})) lines.push(`  --lv-radius-${kebab(k)}: ${v}px;`);
  for (const [k, v] of Object.entries(tokens.typography ?? {})) {
    const n = kebab(k);
    lines.push(`  --lv-text-${n}-size: ${v.fontSize}px;`);
    if ("lineHeight" in v) lines.push(`  --lv-text-${n}-line-height: ${v.lineHeight}px;`);
    if ("letterSpacing" in v) lines.push(`  --lv-text-${n}-letter-spacing: ${v.letterSpacing}px;`);
    lines.push(`  --lv-text-${n}-weight: ${v.fontWeight};`);
  }
  for (const [k, v] of Object.entries(motion.duration ?? {})) lines.push(`  --lv-duration-${kebab(k)}: ${v}ms;`);
  for (const [k, v] of Object.entries(motion.easing ?? {})) lines.push(`  --lv-easing-${kebab(k)}: ${v};`);
  lines.push("}", "");
  lines.push("/* Modo oscuro opcional: se activa con data-theme=\"dark\" o la clase .dark en un contenedor. */");
  lines.push(':root[data-theme="dark"],', '[data-theme="dark"],', ".dark {", "  color-scheme: dark;");
  colorVars(colorDark, lines);
  lines.push("}", "", "@theme inline {");
  for (const k of Object.keys(aliases)) lines.push(`  --color-${k}: var(--${k});`);
  for (const k of Object.keys(color)) lines.push(`  --color-lv-${kebab(k)}: var(--lv-color-${kebab(k)});`);
  for (const [k, v] of Object.entries(fontFamily)) {
    if (v.web) lines.push(`  --font-${kebab(k)}: ${v.web};`);
  }
  for (const k of Object.keys(tokens.radius ?? {})) lines.push(`  --radius-lv-${kebab(k)}: var(--lv-radius-${kebab(k)});`);
  for (const [k, v] of Object.entries(tokens.typography ?? {})) {
    const n = kebab(k);
    lines.push(`  --text-${n}: var(--lv-text-${n}-size);`);
    if ("lineHeight" in v) lines.push(`  --text-${n}--line-height: var(--lv-text-${n}-line-height);`);
    if ("letterSpacing" in v) lines.push(`  --text-${n}--letter-spacing: var(--lv-text-${n}-letter-spacing);`);
    lines.push(`  --text-${n}--font-weight: var(--lv-text-${n}-weight);`);
  }
  for (const k of Object.keys(motion.easing ?? {})) lines.push(`  --ease-${kebab(k)}: var(--lv-easing-${kebab(k)});`);
  lines.push("}", "");
  return lines.join("\n");
}

// ---------- TypeScript (web y móvil) ----------
function obj(entries, indent, fmt) {
  const pad = " ".repeat(indent);
  return `{\n${entries.map(([k, v]) => `${pad}  ${/^[A-Za-z_$][\w$]*$/.test(k) ? k : q(k)}: ${fmt(v)},`).join("\n")}\n${pad}}`;
}

function textStyle(v) {
  const parts = [`fontSize: ${v.fontSize}`];
  if ("lineHeight" in v) parts.push(`lineHeight: ${v.lineHeight}`);
  if ("letterSpacing" in v) parts.push(`letterSpacing: ${v.letterSpacing}`);
  parts.push(`fontWeight: ${q(v.fontWeight)} as const`);
  return `{ ${parts.join(", ")} }`;
}

function buildTs() {
  const tier = Object.entries(tokens.tier ?? {});
  const typo = Object.entries(tokens.typography ?? {});
  return [
    `// ${HEADER}`,
    "",
    "/** Paleta clara (predeterminada). */",
    `export const color = ${obj(Object.entries(color), 0, q)};`,
    "",
    "/** Paleta oscura: mismas claves que `color`. */",
    `export const colorDark: Record<keyof typeof color, string> = ${obj(Object.entries(colorDark), 0, q)};`,
    "",
    `export const tier = ${obj(tier, 0, (v) => `{ color: ${q(color[v.color])}, label: ${q(v.label)} }`)};`,
    "",
    `export const spacing = ${obj(Object.entries(tokens.spacing ?? {}), 0, String)};`,
    "",
    `export const radius = ${obj(Object.entries(tokens.radius ?? {}), 0, String)};`,
    "",
    "/** Estilos de texto (solo propiedades numéricas y peso; la familia va en `textFamily`). */",
    `export const typography = ${obj(typo, 0, textStyle)};`,
    "",
    "/** Familia de cada estilo de texto (clave de `fontFamily`). */",
    `export const textFamily = ${obj(typo.filter(([, v]) => v.family), 0, (v) => `${q(v.family)} as const`)};`,
    "",
    `export const fontFamily = ${obj(Object.entries(fontFamily), 0, (v) => `{ web: ${q(v.web ?? null)}, mobile: ${v.mobile == null ? "null" : q(v.mobile)} as string | null, name: ${q(v.name ?? null)} }`)};`,
    "",
    `export const motion = {\n  duration: ${obj(Object.entries(motion.duration ?? {}), 2, String)},\n  easing: ${obj(Object.entries(motion.easing ?? {}), 2, q)},\n};`,
    "",
  ].join("\n");
}

const outputs = {
  "web/app/tokens.css": buildCss(),
  "web/app/lib/tokens.ts": buildTs(),
  "mobile/src/tokens.ts": buildTs(),
};

const check = process.argv.includes("--check");
const stale = [];
for (const [rel, content] of Object.entries(outputs)) {
  const file = join(root, rel);
  const current = existsSync(file) ? readFileSync(file, "utf8") : null;
  if (current === content) continue;
  if (check) stale.push(rel);
  else {
    writeFileSync(file, content);
    console.log(`escrito ${relative(process.cwd(), file) || rel}`);
  }
}
if (check) {
  if (stale.length) {
    fail(`archivos desactualizados: ${stale.join(", ")}. Ejecuta \`node design/build-tokens.mjs\` y confirma el resultado.`);
  }
  console.log("build-tokens: tokens al día.");
}
