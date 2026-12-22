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
for (const [k, v] of Object.entries(color)) {
  if (!HEX.test(v)) fail(`color.${k} no es un hex válido: ${v}`);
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

const kebab = (s) => s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
const q = (s) => JSON.stringify(s);

// ---------- CSS (web) ----------
function buildCss() {
  const lines = [`/* ${HEADER} */`, "", ":root {"];
  lines.push("  /* Alias usados por las páginas actuales */");
  for (const [k, v] of Object.entries(aliases)) lines.push(`  --${k}: ${color[v].toLowerCase()};`);
  lines.push("", "  /* Tokens semánticos */");
  for (const [k, v] of Object.entries(color)) lines.push(`  --lv-color-${kebab(k)}: ${v.toLowerCase()};`);
  for (const [k, v] of Object.entries(tokens.tier ?? {}))
    lines.push(`  --lv-tier-${k.toLowerCase()}: ${color[v.color].toLowerCase()};`);
  for (const [k, v] of Object.entries(tokens.spacing ?? {})) lines.push(`  --lv-space-${k}: ${v}px;`);
  for (const [k, v] of Object.entries(tokens.radius ?? {})) lines.push(`  --lv-radius-${k}: ${v}px;`);
  for (const [k, v] of Object.entries(tokens.typography ?? {})) {
    lines.push(`  --lv-text-${k}-size: ${v.fontSize}px;`);
    lines.push(`  --lv-text-${k}-weight: ${v.fontWeight};`);
  }
  lines.push("}", "", "@theme inline {");
  for (const k of Object.keys(aliases)) lines.push(`  --color-${k}: var(--${k});`);
  for (const [k, v] of Object.entries(tokens.fontFamily ?? {})) {
    if (v.web) lines.push(`  --font-${k}: ${v.web};`);
  }
  lines.push("}", "");
  return lines.join("\n");
}

// ---------- TypeScript (web y móvil) ----------
function obj(entries, indent, fmt) {
  const pad = " ".repeat(indent);
  return `{\n${entries.map(([k, v]) => `${pad}  ${/^[A-Za-z_$][\w$]*$/.test(k) ? k : q(k)}: ${fmt(v)},`).join("\n")}\n${pad}}`;
}

function buildTs() {
  const tier = Object.entries(tokens.tier ?? {});
  const fonts = Object.entries(tokens.fontFamily ?? {});
  return [
    `// ${HEADER}`,
    "",
    `export const color = ${obj(Object.entries(color), 0, q)};`,
    "",
    `export const tier = ${obj(tier, 0, (v) => `{ color: ${q(color[v.color])}, label: ${q(v.label)} }`)};`,
    "",
    `export const spacing = ${obj(Object.entries(tokens.spacing ?? {}), 0, String)};`,
    "",
    `export const radius = ${obj(Object.entries(tokens.radius ?? {}), 0, String)};`,
    "",
    `export const typography = ${obj(
      Object.entries(tokens.typography ?? {}),
      0,
      (v) => `{ fontSize: ${v.fontSize}, fontWeight: ${q(v.fontWeight)} as const }`,
    )};`,
    "",
    `export const fontFamily = ${obj(fonts, 0, (v) => `{ web: ${q(v.web ?? null)}, mobile: ${v.mobile == null ? "null" : q(v.mobile)} as string | null }`)};`,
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
