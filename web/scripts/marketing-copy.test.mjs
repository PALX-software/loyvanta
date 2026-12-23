// Textos públicos y de la app que no deben prometer lo que el producto no tiene (PROFECO).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const ELITE_SOURCES = {
  "web Elite": read("../app/miembro/dashboard/elite/page.tsx"),
  "web inicio del miembro": read("../app/miembro/dashboard/page.tsx"),
  "app móvil": read("../../mobile/src/screens/ProfileScreen.tsx"),
  "asistente": read("../../server/knowledge/loyvanta-elite.md"),
};

test("Elite no promete beneficios que no existen ni recomienda un proveedor", () => {
  for (const [name, text] of Object.entries(ELITE_SOURCES)) {
    for (const banned of [/lounges? y valet/i, /Personal Shopper ilimitado/i, /Preventas y eventos exclusivos/i, /beneficios VIP/i, /Recomendado/, /Tarjeta \(Stripe\)/]) {
      assert.doesNotMatch(text, banned, `${name}: ${banned}`);
    }
  }
});

test("Elite muestra el precio con IVA incluido y los beneficios reales", () => {
  const web = ELITE_SOURCES["web Elite"];
  const mobile = ELITE_SOURCES["app móvil"];
  assert.match(web, /MXN al mes, IVA incluido/);
  assert.match(web, /El doble de puntos en cada compra registrada en locales participantes/);
  assert.match(web, /Lo conservas hasta el fin del periodo pagado aunque canceles/);
  assert.match(web, /Gana el doble de puntos en tus compras, sin esperar a subir de nivel/);
  assert.match(mobile, /Gana el doble de puntos en tus compras por \$\{subscription\.priceMxn\.toLocaleString\("es-MX"\)\} MXN al mes, IVA incluido/);
  assert.match(ELITE_SOURCES["web inicio del miembro"], /\$199 MXN al mes, IVA incluido/);
  for (const text of [web, mobile]) {
    assert.match(text, /Mercado Pago \(tarjeta o saldo\)/);
    assert.match(text, /Tarjeta de crédito o débito/);
    assert.match(text, /Suscribirme con tarjeta/);
    assert.match(text, /Continuar pago/);
    assert.match(text, /Elegir otra forma de pago/);
    assert.match(text, /replacePending: true/);
    assert.match(text, /Con Mercado Pago la cancelación es definitiva: no podrás reanudarla, pero podrás suscribirte de nuevo cuando termine el periodo\./);
    assert.match(text, /Al cancelar conservas Elite hasta el fin del periodo pagado\. Con Mercado Pago la cancelación es definitiva; después podrás suscribirte de nuevo\./);
  }
});

test("precios anuales con el total con IVA y regla de puntos fijada por la plaza", () => {
  const pricing = read("../app/components/landing/Pricing.tsx");
  assert.match(pricing, /MXN \+ IVA al mes \(pago anual\)/);
  assert.match(pricing, /MXN \+ IVA al año \(\$\{withIva\(plan\.annualTotal\)\} con IVA\) · ahorras/);
  assert.match(pricing, /Puntos por cada peso de compra, según la regla que fija tu plaza/);
  assert.doesNotMatch(pricing, /configurables por local/);
  // El botón del Plan Pro lleva el mismo borde (transparente) que los demás: misma altura.
  assert.match(pricing, /border border-transparent bg-lv-surface-container-lowest text-lv-primary/);
});

test("el aviso de privacidad describe la huella de IP sin llamarla irreversible y menciona la autoridad", () => {
  const notice = read("../app/aviso-de-privacidad/page.tsx");
  assert.doesNotMatch(notice, /irreversible/);
  assert.match(notice, /huella\s+cifrada \(seudonimizada\) de la dirección IP, a partir de la cual no podemos ver la dirección/);
  assert.match(notice, /puedes acudir a la autoridad de protección de datos personales/);
});

// Textos que ven socios, locatarios, administradores y el asistente: ninguno promete
// beneficios que el producto no tiene. Los niveles se asignan solos por puntos y no dan
// beneficios propios; Elite solo duplica los puntos de las compras registradas.
const USER_FACING_ROOTS = ["../app", "../../mobile/src", "../../marketing", "../../server/knowledge"];
const USER_FACING_EXT = /\.(tsx?|mjs|md|html)$/;
const NONEXISTENT_BENEFITS = [/lounge/i, /valet/i, /personal shopper/i, /\bVIP\b/i, /preventa/i, /private shopping/i, /1[.,]5\s?x\s+(?:de\s+)?puntos/i];
// Única excepción: la base del asistente aclara lo que Elite NO incluye, para poder negarlo.
const ALLOWED_LINES = new Set([
  "../../server/knowledge/loyvanta-elite.md:- No incluye otros beneficios (por ejemplo lounges, valet parking, personal shopper o preventas).",
]);

function userFacingFiles() {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(new URL(dir, import.meta.url), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!["node_modules", ".next", "out"].includes(entry.name)) walk(path);
      } else if (USER_FACING_EXT.test(entry.name) && !/\.test\./.test(entry.name)) {
        files.push(path);
      }
    }
  };
  for (const root of USER_FACING_ROOTS) walk(root);
  return files;
}

test("ningún texto para usuarios promete lounges, valet, Personal Shopper, VIP, preventas ni 1.5x por nivel", () => {
  const files = userFacingFiles();
  assert.ok(files.some((f) => f.endsWith("04-upsell-elite.html")) && files.some((f) => f.endsWith("niveles-y-puntos.md")));
  const found = [];
  for (const file of files) {
    read(file).split("\n").forEach((line, i) => {
      if (ALLOWED_LINES.has(`${file}:${line.trim()}`)) return;
      for (const banned of NONEXISTENT_BENEFITS) if (banned.test(line)) found.push(`${file}:${i + 1}: ${banned}`);
    });
  }
  assert.deepEqual(found, []);
});

test("correos de niveles y de Elite: solo funciones reales, precio con IVA y razón social", () => {
  const niveles = read("../../marketing/emails/03-niveles.html");
  assert.match(niveles, /Desde 5,000 puntos/);
  assert.match(niveles, /Desde 15,000 puntos/);
  assert.doesNotMatch(niveles, /cupones exclusivos|eventos|sala/i);
  const elite = read("../../marketing/emails/04-upsell-elite.html");
  assert.match(elite, /MXN al mes, IVA incluido/);
  assert.match(elite, /El doble de puntos en cada compra registrada en locales participantes/);
  assert.match(elite, /conservas Elite hasta el fin del periodo pagado/);
  for (const name of ["01-bienvenida", "02-activacion", "03-niveles", "04-upsell-elite"]) {
    const email = read(`../../marketing/emails/${name}.html`);
    assert.match(email, /Loyvanta by Zeqhora/, name);
    assert.doesNotMatch(email, /Ciudad de México/, name);
  }
  assert.doesNotMatch(read("../../marketing/emails/01-bienvenida.html"), /te detectan automáticamente/);
});

test("el alta de locatarios y los paneles no prometen beneficios premium por multiplicador o nivel", () => {
  assert.doesNotMatch(read("../app/admin/dashboard/locatarios/page.tsx"), /beneficios premium/);
  const alta = read("../app/admin/dashboard/locatarios/nuevo/page.tsx");
  assert.doesNotMatch(alta, /BENEFICIOS PLATINUM|VIP Special|Private Shopping/);
  assert.doesNotMatch(read("../app/miembro/dashboard/page.tsx"), /acceso prioritario/);
  assert.doesNotMatch(read("../app/miembro/dashboard/directorio/page.tsx"), /beneficios exclusivos/);
  assert.match(read("../../server/knowledge/niveles-y-puntos.md"), /no dan beneficios propios/);
});
