// Textos públicos y de la app que no deben prometer lo que el producto no tiene (PROFECO).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
