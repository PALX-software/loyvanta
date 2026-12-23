// Todo texto visible de la web y de la app móvil va en español de México.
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
const ENGLISH_UI = new RegExp(
  "\\b(" +
    [
      "Log ?out", "Log ?in", "Sign ?in", "Sign ?up", "Dashboard", "Settings", "Loading", "Submit", "Save", "Cancel", "Search",
      "Welcome", "PERKS?", "Luxury", "Analytics", "Promotions", "Support", "Help", "Profile", "Upgrade", "Partner",
      "Brand", "Members?", "Points", "Rewards", "Engagement", "Insights", "Tagline", "Mall",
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
  for (const ok of ["Cerrar sesión", "Cancelar", "Panel de marca", "Buscar comercios", "Beneficio", "Miembro Gold", "Puntos Loyvanta", "Lema"]) {
    assert.ok(!ENGLISH_UI.test(ok), ok);
  }
});
