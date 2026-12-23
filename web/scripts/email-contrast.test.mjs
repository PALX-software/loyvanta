// Contraste de los correos de marketing: cada texto con color en línea debe leerse sobre
// el fondo en línea más cercano (propio o heredado) con una relación de al menos 4.5:1.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const EMAILS = new URL("../../marketing/emails/", import.meta.url);
const VOID = new Set(["meta", "br", "img", "hr", "input", "link", "col", "area", "base", "source", "wbr"]);
const MIN_RATIO = 4.5;

function hexToRgb(hex) {
  let h = hex.replace("#", "").toLowerCase();
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  assert.match(h, /^[0-9a-f]{6}$/, `color no válido: ${hex}`);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const styleProp = (style, prop) => {
  const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*(#[0-9a-fA-F]{3,6})\\b`).exec(style);
  return m ? m[1] : null;
};

// Pares [color, fondo] de cada elemento con color en línea, con el fondo heredado de sus
// ancestros (o #ffffff si ninguno lo declara) y el color heredado para el texto suelto.
export function colorPairs(html) {
  const pairs = [];
  const stack = [{ tag: "#root", bg: "#ffffff", color: "#000000" }];
  const tagRe = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>/g;
  let m;
  while ((m = tagRe.exec(html))) {
    if (!m[2]) continue;
    const [, closing, rawTag, attrs] = m;
    const tag = rawTag.toLowerCase();
    if (closing) {
      const idx = stack.map((s) => s.tag).lastIndexOf(tag);
      if (idx > 0) stack.length = idx;
      continue;
    }
    const parent = stack[stack.length - 1];
    const style = /style\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? "";
    const bg = styleProp(style, "background-color") ?? styleProp(style, "background") ?? parent.bg;
    const color = styleProp(style, "color") ?? parent.color;
    if (styleProp(style, "color")) {
      const line = html.slice(0, m.index).split("\n").length;
      pairs.push({ color, bg, line, tag });
    }
    if (!VOID.has(tag) && !/\/\s*$/.test(attrs)) stack.push({ tag, bg, color });
  }
  return pairs;
}

const emailFiles = () => readdirSync(EMAILS).filter((f) => f.endsWith(".html"));

test("el cálculo de contraste coincide con los valores conocidos de WCAG", () => {
  assert.equal(contrast("#000000", "#ffffff").toFixed(1), "21.0");
  assert.ok(contrast("#94A3B8", "#F5F6FA") < MIN_RATIO);
  assert.ok(contrast("#EAB308", "#ffffff") < MIN_RATIO);
  assert.ok(contrast("#475569", "#F5F6FA") >= MIN_RATIO);
  assert.ok(contrast("#B45309", "#ffffff") >= MIN_RATIO);
  const pairs = colorPairs('<td style="background-color:#0F172A;"><p style="color:#EAB308;">x</p></td><p style="color:#B45309;">y</p>');
  assert.deepEqual(pairs.map(({ color, bg }) => [color, bg]), [["#EAB308", "#0F172A"], ["#B45309", "#ffffff"]]);
});

test("los textos de los correos tienen contraste de al menos 4.5:1 sobre su fondo", () => {
  const files = emailFiles();
  assert.ok(files.length >= 4);
  const failures = [];
  for (const file of files) {
    const pairs = colorPairs(readFileSync(new URL(file, EMAILS), "utf8"));
    assert.ok(pairs.length > 0, file);
    for (const { color, bg, line } of pairs) {
      const ratio = contrast(color, bg);
      if (ratio < MIN_RATIO) failures.push(`${file}:${line}: ${color} sobre ${bg} = ${ratio.toFixed(2)}`);
    }
  }
  assert.deepEqual(failures, []);
});

test("los correos no usan los grises ni el amarillo de bajo contraste sobre fondos claros", () => {
  for (const file of emailFiles()) {
    for (const { color, bg, line } of colorPairs(readFileSync(new URL(file, EMAILS), "utf8"))) {
      const light = luminance(bg) > 0.5;
      if (!light) continue;
      assert.notEqual(color.toUpperCase(), "#94A3B8", `${file}:${line}`);
      assert.notEqual(color.toUpperCase(), "#EAB308", `${file}:${line}`);
    }
  }
});
