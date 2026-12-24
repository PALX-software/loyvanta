// Contraste de los correos de marketing: cada texto (con color propio o heredado) debe
// leerse sobre el fondo más cercano (propio o heredado) con una relación de al menos 4.5:1.
// Un color o fondo que el escáner no sabe leer hace fallar la prueba, en vez de ignorarse.
// También falla con lo que podría cambiar el color o el fondo sin que el escáner lo vea:
// hojas <style>, atributos class, opacity, el atributo background y enlaces <a> sin color
// propio (cada cliente de correo les pone su azul).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const EMAILS = new URL("../../marketing/emails/", import.meta.url);
const VOID = new Set(["meta", "br", "img", "hr", "input", "link", "col", "area", "base", "source", "wbr"]);
// Contenido que no se muestra como texto del correo.
const NON_TEXT = new Set(["head", "title", "style", "script"]);
const MIN_RATIO = 4.5;
const NAMED = { white: "#ffffff", black: "#000000" };

// Normaliza un color CSS a #rrggbb. Lanza un error si no lo puede leer o si es
// transparente o semitransparente (su contraste dependería de lo que haya debajo).
export function parseColor(raw) {
  const value = String(raw).trim().toLowerCase();
  if (NAMED[value]) return NAMED[value];
  let m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(value);
  if (m) {
    let h = m[1];
    if (h.length <= 4) h = h.split("").map((c) => c + c).join("");
    if (h.length === 8) {
      if (h.slice(6) !== "ff") throw new Error(`color semitransparente: ${raw}`);
      h = h.slice(0, 6);
    }
    return `#${h}`;
  }
  m = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([\d.]+%?)\s*)?\)$/.exec(value);
  if (m) {
    const alpha = m[4];
    if (alpha !== undefined && !["1", "1.0", "100%"].includes(alpha)) throw new Error(`color semitransparente: ${raw}`);
    const channels = m.slice(1, 4).map(Number);
    if (channels.some((c) => c > 255)) throw new Error(`color no válido: ${raw}`);
    return `#${channels.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
  }
  throw new Error(`color que el escáner no sabe leer: ${raw}`);
}

function hexToRgb(hex) {
  const h = parseColor(hex).slice(1);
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

// Declaraciones del atributo style, con el nombre de la propiedad en minúsculas. Si una
// propiedad se repite gana la última, salvo que una anterior lleve !important y la
// última no (como en CSS).
export function declarations(style) {
  const out = {};
  const important = new Set();
  for (const part of style.split(";")) {
    const idx = part.indexOf(":");
    if (idx < 0) continue;
    const name = part.slice(0, idx).trim().toLowerCase();
    const raw = part.slice(idx + 1);
    const isImportant = /!\s*important\s*$/i.test(raw.trim());
    if (important.has(name) && !isImportant) continue;
    if (isImportant) important.add(name);
    out[name] = raw.replace(/!\s*important\s*$/i, "").trim();
  }
  return out;
}

const attr = (attrs, name) => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3]) : null;
};

// Fondo declarado por el elemento: background-color, el color de la forma abreviada
// background, o el atributo bgcolor. null si no declara ninguno (se hereda).
function backgroundOf(decl, attrs, parentBg) {
  const image = decl["background-image"];
  if (image !== undefined && !/^none$/i.test(image)) throw new Error(`fondo con imagen o degradado: ${image}`);
  const value = decl["background-color"] ?? decl.background;
  if (value !== undefined) {
    const v = value.toLowerCase();
    if (v === "inherit" || v === "none" || v === "transparent" || v === "initial") return parentBg;
    if (decl["background-color"] !== undefined) return parseColor(value);
    // Forma abreviada: un degradado no se puede evaluar; con una imagen vale el color de
    // respaldo declarado junto a ella.
    if (/gradient\(/i.test(value)) throw new Error(`fondo con degradado: ${value}`);
    const tokens = value.replace(/url\([^)]*\)/gi, " ").match(/rgba?\([^)]*\)|#[0-9a-f]+|[a-z-]+/gi) ?? [];
    const color = tokens.find((t) => /^(#|rgb)/i.test(t) || NAMED[t.toLowerCase()]);
    if (!color) throw new Error(`fondo que el escáner no sabe leer: ${value}`);
    return parseColor(color);
  }
  const bgcolor = attr(attrs, "bgcolor");
  return bgcolor !== null ? parseColor(bgcolor) : parentBg;
}

function colorOf(decl, attrs, tag, parentColor) {
  const value = decl.color ?? (tag === "font" ? attr(attrs, "color") : null);
  if (value === null || value === undefined) return { color: parentColor, own: false };
  if (/^(inherit|initial|currentcolor)$/i.test(value.trim())) return { color: parentColor, own: false };
  return { color: parseColor(value), own: true };
}

// Recorre el HTML y devuelve:
// - elements: [color, fondo] de cada elemento que declara su color;
// - texts: [color, fondo] de cada texto visible, con el color y el fondo heredados.
// Los textos ocultos (display:none) no se evalúan.
export function analyze(html) {
  const elements = [];
  const texts = [];
  const stack = [{ tag: "#root", bg: "#ffffff", color: "#000000", hidden: false }];
  const tagRe = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  const lineAt = (index) => html.slice(0, index).split("\n").length;
  let last = 0;
  let m;
  const flushText = (end) => {
    const raw = html.slice(last, end);
    const text = raw.replace(/&nbsp;|&#160;/gi, " ").trim();
    const top = stack[stack.length - 1];
    if (text && !top.hidden && !stack.some((s) => NON_TEXT.has(s.tag))) {
      texts.push({ color: top.color, bg: top.bg, line: lineAt(last + raw.search(/\S/)), tag: top.tag, text: text.slice(0, 40) });
    }
  };
  while ((m = tagRe.exec(html))) {
    flushText(m.index);
    last = tagRe.lastIndex;
    if (!m[2]) continue;
    const [, closing, rawTag, attrs] = m;
    const tag = rawTag.toLowerCase();
    if (closing) {
      const idx = stack.map((s) => s.tag).lastIndexOf(tag);
      if (idx > 0) stack.length = idx;
      continue;
    }
    const parent = stack[stack.length - 1];
    const line = lineAt(m.index);
    const decl = declarations(attr(attrs, "style") ?? "");
    let bg;
    let color;
    try {
      if (tag === "style") throw new Error("hoja <style>: el escáner solo evalúa estilos en línea");
      if (attr(attrs, "class") !== null) throw new Error("atributo class: el escáner solo evalúa estilos en línea");
      if (attr(attrs, "background") !== null) throw new Error("atributo background (imagen de fondo)");
      if (decl.opacity !== undefined) throw new Error(`opacity: ${decl.opacity}`);
      if (tag === "a" && (decl.color === undefined || /^(inherit|initial|currentcolor)$/i.test(decl.color.trim()))) {
        throw new Error("enlace <a> sin color en línea");
      }
      bg = backgroundOf(decl, attrs, parent.bg);
      color = colorOf(decl, attrs, tag, parent.color);
    } catch (err) {
      throw new Error(`línea ${line}: ${err.message}`);
    }
    const hidden = parent.hidden || /^none$/i.test(decl.display ?? "");
    if (color.own && !hidden) elements.push({ color: color.color, bg, line, tag });
    if (!VOID.has(tag) && !/\/\s*$/.test(attrs)) stack.push({ tag, bg, color: color.color, hidden });
  }
  flushText(html.length);
  return { elements, texts };
}

// Compatibilidad: pares de los elementos que declaran color.
export const colorPairs = (html) => analyze(html).elements;

const emailFiles = () => readdirSync(EMAILS).filter((f) => f.endsWith(".html"));

test("el cálculo de contraste coincide con los valores conocidos de WCAG", () => {
  assert.equal(contrast("#000000", "#ffffff").toFixed(1), "21.0");
  assert.ok(contrast("#94A3B8", "#F5F6FA") < MIN_RATIO);
  assert.ok(contrast("#EAB308", "#ffffff") < MIN_RATIO);
  assert.ok(contrast("#475569", "#F5F6FA") >= MIN_RATIO);
  assert.ok(contrast("#B45309", "#ffffff") >= MIN_RATIO);
  const pairs = colorPairs('<td style="background-color:#0F172A;"><p style="color:#EAB308;">x</p></td><p style="color:#B45309;">y</p>');
  assert.deepEqual(pairs.map(({ color, bg }) => [color, bg]), [["#eab308", "#0f172a"], ["#b45309", "#ffffff"]]);
});

test("lee colores con nombre, rgb(), hex de 4 y 8 dígitos, comillas simples, mayúsculas y bgcolor", () => {
  assert.equal(parseColor("white"), "#ffffff");
  assert.equal(parseColor("rgb(15, 23, 42)"), "#0f172a");
  assert.equal(parseColor("rgba(15,23,42,1)"), "#0f172a");
  assert.equal(parseColor("#0F172AFF"), "#0f172a");
  assert.equal(parseColor("#FFFF"), "#ffffff");
  const html = `<td bgcolor="#0F172A"><p style='COLOR: #94A3B8'>a</p></td>`
    + `<div style="BACKGROUND: #0F172A url(x.png) no-repeat"><span style="Color:rgb(0,0,0)">b</span></div>`;
  assert.deepEqual(colorPairs(html).map(({ color, bg }) => [color, bg]), [["#94a3b8", "#0f172a"], ["#000000", "#0f172a"]]);
});

test("falla con colores o fondos que no sabe leer", () => {
  for (const html of [
    '<p style="color: navy">x</p>',
    '<p style="color: hsl(0, 0%, 0%)">x</p>',
    '<p style="color: #00000080">x</p>',
    '<p style="color: rgba(0,0,0,.5)">x</p>',
    '<td style="background: url(fondo.png)"><p>x</p></td>',
    '<td style="background-image: linear-gradient(#000, #fff); background: linear-gradient(#000, #fff)">x</td>',
    '<td bgcolor="navy">x</td>',
    '<font color="teal">x</font>',
  ]) {
    assert.throws(() => analyze(html), /escáner|semitransparente|no válido|degradado|imagen/, html);
  }
});

test("falla con <style>, class, opacity, el atributo background y enlaces sin color propio", () => {
  for (const [html, reason] of [
    ["<style>p { color: #94A3B8 }</style><p>x</p>", /<style>/],
    ['<p class="tenue">x</p>', /class/],
    ['<p style="color:#000; opacity:0.5">x</p>', /opacity/],
    ['<td background="fondo.png"><p>x</p></td>', /background/],
    ['<a href="#">x</a>', /enlace/],
    ['<a href="#" style="text-decoration:none">x</a>', /enlace/],
    ['<a href="#" style="color:inherit">x</a>', /enlace/],
  ]) {
    assert.throws(() => analyze(html), reason, html);
  }
  // Un enlace con color propio y un bgcolor siguen siendo válidos.
  assert.deepEqual(analyze('<td bgcolor="#ffffff"><a href="#" style="color:#0F172A">x</a></td>').elements.map(({ color }) => color), ["#0f172a"]);
});

test("con declaraciones repetidas respeta !important", () => {
  assert.equal(declarations("color:#000 !important; color:#94A3B8").color, "#000");
  assert.equal(declarations("color:#000; color:#94A3B8").color, "#94A3B8");
  assert.equal(declarations("color:#000 !important; color:#94A3B8 ! IMPORTANT").color, "#94A3B8");
  assert.equal(declarations("COLOR:#111 !important;color:#222").color, "#111");
  const [pair] = colorPairs('<p style="color:#0F172A !important; color:#94A3B8">x</p>');
  assert.equal(pair.color, "#0f172a");
  // También para el fondo: el !important gana aunque venga antes.
  const { texts } = analyze('<td style="background-color:#0F172A !important; background-color:#ffffff"><p style="color:#ffffff">x</p></td>');
  assert.deepEqual(texts.map(({ bg }) => bg), ["#0f172a"]);
});

test("evalúa el texto que hereda el color dentro de un elemento que cambia el fondo", () => {
  const { texts } = analyze('<div style="color:#0F172A"><td style="background-color:#0F172A">Hola <b>mundo</b></td></div>');
  assert.deepEqual(texts.map(({ color, bg, text }) => [color, bg, text]), [["#0f172a", "#0f172a", "Hola"], ["#0f172a", "#0f172a", "mundo"]]);
  assert.ok(texts.every(({ color, bg }) => contrast(color, bg) < MIN_RATIO));
  // El texto oculto del preencabezado no se evalúa.
  assert.deepEqual(analyze('<div style="display:none">vista previa</div>').texts, []);
});

test("los textos de los correos tienen contraste de al menos 4.5:1 sobre su fondo", () => {
  const files = emailFiles();
  assert.ok(files.length >= 3);
  const failures = [];
  for (const file of files) {
    const { elements, texts } = analyze(readFileSync(new URL(file, EMAILS), "utf8"));
    assert.ok(elements.length > 0, file);
    assert.ok(texts.length > 0, file);
    for (const { color, bg, line } of [...elements, ...texts]) {
      const ratio = contrast(color, bg);
      if (ratio < MIN_RATIO) failures.push(`${file}:${line}: ${color} sobre ${bg} = ${ratio.toFixed(2)}`);
    }
  }
  assert.deepEqual([...new Set(failures)], []);
});

test("los correos no usan los grises ni el amarillo de bajo contraste sobre fondos claros", () => {
  for (const file of emailFiles()) {
    for (const { color, bg, line } of colorPairs(readFileSync(new URL(file, EMAILS), "utf8"))) {
      const light = luminance(bg) > 0.5;
      if (!light) continue;
      assert.notEqual(color, "#94a3b8", `${file}:${line}`);
      assert.notEqual(color, "#eab308", `${file}:${line}`);
    }
  }
});
