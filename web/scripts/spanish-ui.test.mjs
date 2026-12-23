// Todo texto visible de la web, de la app móvil y de los correos de marketing va en español de México.
// Revisa el texto JSX, los atributos que se leen en pantalla o con lector de pantalla y las
// cadenas de texto del código, y falla si aparece una palabra de interfaz común en inglés.
// Los identificadores (clases CSS, rutas, valores de enums, nombres de pantalla) no cuentan.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const ROOTS = ["../app", "../../mobile/src"];
const EMAILS_DIR = "../../marketing/emails";
const ENGLISH_UI = new RegExp(
  "\\b(" +
    [
      "Log ?out", "Log ?in", "Sign ?in", "Sign ?up", "Dashboard", "Settings", "Loading", "Submit", "Save", "Cancel", "Search",
      "Welcome", "PERKS?", "Luxury", "Analytics", "Promotions", "Support", "Help", "Profile", "Upgrade", "Partner",
      "Brand", "Members?", "Points", "Rewards", "Engagement", "Insights", "Tagline", "Mall",
      "Home", "Wallet", "Coupons?", "Stores?", "E-?mail", "Password", "Next", "Back", "Benefits?", "Deals?",
    ].join("|") +
    ")\\b",
  "i",
);
// Atributos JSX que se muestran o se leen en voz alta.
const TEXT_ATTRIBUTES = new Set(["placeholder", "aria-label", "aria-description", "alt", "title", "label", "accessibilityLabel", "accessibilityHint"]);
// Atributos y llamadas cuyos textos son identificadores, no texto visible.
const CODE_CALLS = /^(require|navigation\.navigate|navigate|console\.\w+|router\.(push|replace)|fetch|apiFetch|api\.(get|post|patch|put|delete))$/;
// Excepciones mínimas, «archivo: texto»; hoy no hace falta ninguna.
const ALLOWED = new Set([]);

function isIdentifierLike(text) {
  if (/\s/.test(text)) return false;
  // Rutas, URLs, claves con separadores, valores de enum (PERK, EARN) e identificadores camelCase.
  return /[/_.:#?=&@-]/.test(text) || /^[A-Z0-9_]+$/.test(text) || /^[a-z]/.test(text);
}

function sourceFiles() {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(new URL(dir, import.meta.url), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!["node_modules", ".next", "out"].includes(entry.name)) walk(path);
      } else if (/\.tsx?$/.test(entry.name) && !/\.d\.ts$/.test(entry.name)) {
        files.push(path);
      }
    }
  };
  for (const root of ROOTS) walk(root);
  return files;
}

/** Textos visibles de un archivo: [línea, texto]. */
export function visibleTexts(fileName, source) {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = [];
  const add = (node, text) => {
    if (text.trim()) found.push([sf.getLineAndCharacterOfPosition(node.getStart()).line + 1, text.trim()]);
  };
  const visit = (node) => {
    if (ts.isJsxText(node)) {
      add(node, node.text);
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      const parent = ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) ? node.parent.parent : node.parent;
      const attribute = ts.isJsxAttribute(parent) ? parent : ts.isJsxExpression(parent) && ts.isJsxAttribute(parent.parent) ? parent.parent : null;
      if (attribute) {
        if (TEXT_ATTRIBUTES.has(attribute.name.getText(sf))) add(node, node.text);
      } else if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) || ts.isLiteralTypeNode(parent)) {
        // Módulos y tipos literales no son texto visible.
      } else if (ts.isCallExpression(parent) && CODE_CALLS.test(parent.expression.getText(sf))) {
        // Nombres de pantalla, rutas de la API y mensajes de consola.
      } else if (ts.isNewExpression(parent) && /Error$/.test(parent.expression.getText(sf))) {
        // Errores para desarrolladores.
      } else if (!isIdentifierLike(node.text)) {
        add(node, node.text);
      } else if (/^[A-Z][a-z]+$/.test(node.text)) {
        // Una sola palabra con mayúscula inicial, como una etiqueta de menú («Analytics»).
        add(node, node.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

test("ningún texto visible de la web ni de la app móvil usa palabras de interfaz en inglés", () => {
  const files = sourceFiles();
  for (const expected of ["comercio/dashboard/ComercioShell.tsx", "miembro/dashboard/page.tsx", "screens/HomeScreen.tsx", "components/landing/Pricing.tsx"]) {
    assert.ok(files.some((f) => f.endsWith(expected)), expected);
  }
  const found = [];
  for (const file of files) {
    for (const [line, text] of visibleTexts(file, readFileSync(new URL(file, import.meta.url), "utf8"))) {
      if (ALLOWED.has(`${file}: ${text}`)) continue;
      const m = ENGLISH_UI.exec(text);
      if (m) found.push(`${file}:${line}: «${m[1]}» en «${text.slice(0, 80)}»`);
    }
  }
  assert.deepEqual(found, []);
});

/** Texto visible de un correo HTML: sin <style>, comentarios ni etiquetas; incluye alt y title. */
export function emailVisibleText(html) {
  const attrs = [...html.matchAll(/\s(?:alt|title)="([^"]*)"/gi)].map((m) => m[1]);
  const body = html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&[a-z]+;|&#\d+;/gi, " ");
  return [body, ...attrs]
    .join(" ")
    .replace(/\{\{[^}]*\}\}/g, " ") // etiquetas del ESP ({{first_name}})
    .replace(/\s+/g, " ")
    .trim();
}

test("ningún texto visible de los correos de marketing usa palabras de interfaz en inglés", () => {
  const dir = new URL(EMAILS_DIR, import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith(".html"));
  assert.ok(files.length >= 4, "faltan correos en marketing/emails");
  const found = [];
  for (const file of files) {
    const text = emailVisibleText(readFileSync(new URL(`${EMAILS_DIR}/${file}`, import.meta.url), "utf8"));
    const re = new RegExp(ENGLISH_UI.source, "gi");
    for (const m of text.matchAll(re)) found.push(`${file}: «${m[1]}» en «…${text.slice(Math.max(0, m.index - 30), m.index + 40)}…»`);
  }
  assert.deepEqual(found, []);
});

test("el texto visible de un correo ignora etiquetas, estilos y merge tags", () => {
  const html = `<html><head><style>.home{color:red}</style><title>Tu membresía</title></head>
    <body><!-- Wallet --><a href="{{app_link}}/home" class="next">Ver tiendas</a>
    <img alt="Logotipo de Loyvanta" src="x.png"><p>Hola {{first_name}}, tus Coupons</p></body></html>`;
  const text = emailVisibleText(html);
  assert.equal(text.includes("home"), false);
  assert.equal(text.includes("Wallet"), false);
  assert.equal(text.includes("first_name"), false);
  assert.match(text, /Logotipo de Loyvanta/);
  assert.deepEqual([...text.matchAll(new RegExp(ENGLISH_UI.source, "gi"))].map((m) => m[1]), ["Coupons"]);
});

test("el escáner detecta textos en inglés y respeta identificadores y textos en español", () => {
  const sample = `
    import Link from "next/link";
    const nav = [{ href: "/comercio/dashboard", label: "Analytics" }, { label: "Panel" }];
    type Tipo = "PERK" | "DISCOUNT";
    export function A({ c }: { c: { type: Tipo } }) {
      const perk = c.type === "PERK";
      navigation.navigate("Login");
      return (
        <div className="dashboard-card">
          <p>{c.type} PERK</p>
          <button onClick={() => {}}>↪ Logout</button>
          <input placeholder="Search stores" aria-label="Buscar comercios" id="login-email" />
          <span title="Cerrar sesión">Cancelar</span>
          <p>{perk ? "Welcome back" : "Te damos la bienvenida"}</p>
        </div>
      );
    }`;
  const hits = visibleTexts("muestra.tsx", sample)
    .map(([, text]) => text)
    .filter((text) => ENGLISH_UI.test(text));
  assert.deepEqual(hits, ["Analytics", "PERK", "↪ Logout", "Search stores", "Welcome back"]);
  for (const bad of ["Home", "My Wallet", "Coupons", "Stores", "Email", "E-mail", "Password", "Next", "Back", "Benefits", "Hot Deals"]) {
    assert.ok(ENGLISH_UI.test(bad), bad);
  }
  for (const ok of [
    "Cerrar sesión", "Cancelar", "Panel de marca", "Buscar comercios", "Beneficio", "Miembro Gold", "Puntos Loyvanta", "Lema",
    "Inicio", "Billetera", "Cupones", "Tiendas", "Correo electrónico", "Contraseña", "Siguiente", "Regresar", "Beneficios",
    "Ofertas", "Homenaje", "Backstage de la plaza", "Nextel", "Restore",
  ]) {
    assert.ok(!ENGLISH_UI.test(ok), ok);
  }
});
