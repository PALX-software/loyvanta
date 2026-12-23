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
  assert.match(web, /Gana el doble de puntos en cada compra registrada en locales participantes\./);
  assert.match(web, /★ SUSCRIPCIÓN MENSUAL/);
  assert.match(mobile, /Gana el doble de puntos en tus compras por \$\{subscription\.priceMxn\.toLocaleString\("es-MX", \{ minimumFractionDigits: 2, maximumFractionDigits: 2 \}\)\} MXN al mes, IVA incluido/);
  assert.match(ELITE_SOURCES["web inicio del miembro"], /\$230\.84 MXN al mes, IVA incluido \(\$199 \+ IVA\)/);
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

// Precio de Elite: $199 + IVA (16 %) = $230.84, calculado como en server/src/lib/elitePrice.ts.
const ELITE_PRICE_SOURCE = read("../../server/src/lib/elitePrice.ts");
const centsConst = (name) => Number(ELITE_PRICE_SOURCE.match(new RegExp(`export const ${name} = ([\\d_]+);`))[1].replaceAll("_", ""));
const ELITE_MEMBER_FILES = {
  ...ELITE_SOURCES,
  "correo de Elite": read("../../marketing/emails/04-upsell-elite.html"),
  "README de correos": read("../../marketing/emails/README.md"),
};

test("el precio de Elite del servidor es $199 + 16 % de IVA = $230.84", () => {
  assert.equal(centsConst("ELITE_BASE_CENTS"), 19900);
  assert.equal(centsConst("ELITE_IVA_PERCENT"), 16);
  assert.equal((19900 * 116) / 100, 23084);
  assert.match(ELITE_PRICE_SOURCE, /export const ELITE_TOTAL_CENTS = \(ELITE_BASE_CENTS \* \(100 \+ ELITE_IVA_PERCENT\)\) \/ 100;/);
});

test("Elite (LFPC art. 7 Bis): el miembro ve el total con IVA, nunca «$199» solo", () => {
  for (const [name, text] of Object.entries(ELITE_MEMBER_FILES)) {
    for (const match of text.matchAll(/\$\s?199\b/g)) {
      const after = text.slice(match.index + match[0].length, match.index + match[0].length + 12);
      assert.match(after, /^( MXN)? \+ IVA/, `${name}: «$199» sin «+ IVA» junto: «${text.slice(match.index, match.index + 40)}»`);
    }
    assert.doesNotMatch(text, /199[^.\n]{0,30}IVA incluido/, `${name}: «$199 … IVA incluido»`);
  }
  // Textos fijos: el total exacto con IVA como precio principal.
  for (const name of ["web inicio del miembro", "asistente", "correo de Elite", "README de correos"]) {
    assert.match(ELITE_MEMBER_FILES[name], /\$230\.84 (<span[^>]*>)?MXN al mes, IVA incluido/, name);
  }
  // El portal y la app muestran el total que devuelve la API, con dos decimales y el desglose.
  assert.match(ELITE_SOURCES["web Elite"], /\$\{formatMxn\(sub\.priceMxn\)\}/);
  assert.match(ELITE_SOURCES["web Elite"], /minimumFractionDigits: 2, maximumFractionDigits: 2/);
  assert.match(ELITE_SOURCES["web Elite"], /\(\$\{sub\.priceBaseMxn\.toLocaleString\("es-MX"\)\} \+ IVA\)/);
  assert.match(ELITE_SOURCES["app móvil"], / \(\$\$\{subscription\.priceBaseMxn\.toLocaleString\("es-MX"\)\} \+ IVA\)/);
  assert.match(ELITE_MEMBER_FILES["correo de Elite"], /\(\$199 \+ IVA\)/);
});

test("los planes para plazas no mencionan Elite: el cambio de precio no los toca", () => {
  const pricing = read("../app/components/landing/Pricing.tsx");
  assert.doesNotMatch(pricing, /Elite/i);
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
const USER_FACING_ROOTS = ["../app", "../public", "../../mobile/src", "../../marketing", "../../server/knowledge", "../../server/src/assistant"];
// Archivos sueltos con textos que se muestran: configuración de la app y datos de demostración.
const USER_FACING_FILES = ["../../mobile/app.json", "../../server/prisma/seed.ts"];
const USER_FACING_EXT = /\.(tsx?|mjs|md|html|json|txt|xml|svg|webmanifest)$/;
const NONEXISTENT_BENEFITS = [
  /lounge|valet|personal shopper|preventa|private shopping/i,
  /\bVIP\b/i,
  /sala\s+vip|eventos exclusivos/i,
  /exclusivi?dad|exclusiv[oa]s?\b/i,
  /prioritari/i,
  /1[.,]5\s?x/i,
  // Elite es una suscripción mensual de puntos dobles, no una membresía premium o de lujo.
  /\bpr[eé]mium\b/i,
  /\bluj(o|os[oa]s?)\b/i,
  /\bluxury\b/i,
  // El panel muestra lo registrado en la plaza, no un «ecosistema» ni análisis en tiempo real.
  /\becosistema\b/i,
  /inteligencia en tiempo real/i,
  // Frases ya retiradas: Elite no sustituye a los niveles.
  /sin esperar a subir de nivel/i,
];
// Excepciones mínimas, línea por línea:
// - la base del asistente aclara lo que Elite NO incluye, para poder negarlo;
// - el alta de locatarios ofrece 1.5x como multiplicador de puntos de la tienda (función real).
const ALLOWED_LINES = new Set([
  "../../server/knowledge/loyvanta-elite.md:- No incluye otros beneficios (por ejemplo lounges, valet parking, personal shopper o preventas).",
  '../app/admin/dashboard/locatarios/nuevo/page.tsx:{ value: 1.5, label: "1.5x" },',
]);

function userFacingFiles() {
  const files = [...USER_FACING_FILES];
  const walk = (dir) => {
    for (const entry of readdirSync(new URL(dir, import.meta.url), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!["node_modules", ".next", "out"].includes(entry.name)) walk(path);
      } else if (USER_FACING_EXT.test(entry.name) && !/\.test\./.test(entry.name) && entry.name !== "package-lock.json") {
        files.push(path);
      }
    }
  };
  for (const root of USER_FACING_ROOTS) walk(root);
  return files;
}

test("ningún texto para usuarios promete lounges, valet, Personal Shopper, VIP, exclusividad, prioridad, preventas ni 1.5x por nivel", () => {
  const files = userFacingFiles();
  for (const expected of ["04-upsell-elite.html", "niveles-y-puntos.md", "app.json", "seed.ts", "DirectoryScreen.tsx", "Pricing.tsx", "assistant/tools.ts"]) {
    assert.ok(files.some((f) => f.endsWith(expected)), expected);
  }
  const found = [];
  for (const file of files) {
    read(file).split("\n").forEach((line, i) => {
      if (ALLOWED_LINES.has(`${file}:${line.trim()}`)) return;
      for (const banned of NONEXISTENT_BENEFITS) if (banned.test(line)) found.push(`${file}:${i + 1}: ${banned}`);
    });
  }
  assert.deepEqual(found, []);
});

// Marcas reales: ni los textos para usuarios, ni los datos de demostración, ni los de las
// evaluaciones del asistente las usan (tiendas, correos y promociones son ficticios).
const REAL_BRANDS = ["Zara", "Liverpool", "Starbucks", "Sanborns", "Nike", "Cinépolis", "Cinepolis", "Saint Laurent",
  "Gucci", "Sephora", "Apple", "Adidas", "Palacio de Hierro"];
const REAL_BRAND = new RegExp(`(^|[^\\p{L}\\p{N}])(${REAL_BRANDS.join("|")})(?![\\p{L}\\p{N}])`, "iu");
const BRAND_SCAN_ROOTS = [...USER_FACING_ROOTS, "../../server/evals"];
const BRAND_SCAN_FILES = [...USER_FACING_FILES, "../../server/test/evals.test.ts"];
// Excepciones mínimas, línea por línea («archivo:línea»); hoy no hace falta ninguna.
const BRAND_ALLOWED_LINES = new Set([]);
// Nombres técnicos de metadatos web que contienen «apple» y no son una marca en pantalla.
const BRAND_TECH_TOKENS = /\bapple-(touch-icon|touch-startup-image|mobile-web-app)[\w-]*/gi;
const brandMatch = (line) => REAL_BRAND.exec(line.replace(BRAND_TECH_TOKENS, ""));

function brandScanFiles() {
  const files = [...BRAND_SCAN_FILES];
  const walk = (dir) => {
    for (const entry of readdirSync(new URL(dir, import.meta.url), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!["node_modules", ".next", "out"].includes(entry.name)) walk(path);
      } else if (/\.(tsx?|mjs|md|html|json|txt|xml|svg|webmanifest)$/.test(entry.name) && entry.name !== "package-lock.json") {
        files.push(path);
      }
    }
  };
  for (const root of BRAND_SCAN_ROOTS) walk(root);
  return files;
}

test("ningún texto, dato de demostración ni evaluación usa marcas reales", () => {
  const files = brandScanFiles();
  for (const expected of ["server/evals/fixture.ts", "server/evals/cases.ts", "server/test/evals.test.ts", "server/prisma/seed.ts", "02-activacion.html"]) {
    assert.ok(files.some((f) => f.endsWith(expected)), expected);
  }
  const found = [];
  for (const file of files) {
    read(file).split("\n").forEach((line, i) => {
      if (BRAND_ALLOWED_LINES.has(`${file}:${line.trim()}`)) return;
      const m = brandMatch(line);
      if (m) found.push(`${file}:${i + 1}: ${m[2]}`);
    });
  }
  assert.deepEqual(found, []);
});

test("el escáner de marcas reales detecta cada marca y no confunde palabras comunes", () => {
  for (const sample of ["Cupón en ZARA", "Gerente Liverpool", "starbucks@eval.mx", "Café en Starbucks.", "Sanborns", "tenis Nike",
    "Cinépolis VIP", "cinepolis", "Saint Laurent", "Gucci", "Sephora", "Apple Pay", "adidas", "Palacio de Hierro"]) {
    assert.ok(REAL_BRAND.test(sample), sample);
  }
  // Identificadores de código y palabras que solo contienen el nombre no cuentan.
  for (const sample of ["Nativa Moda", "Café Brújula", "pineapple", "appleWebApp", "Zarazas", "Nikel"]) {
    assert.ok(!REAL_BRAND.test(sample), sample);
  }
  // Metadatos de iconos y de la app web: no son la marca, pero «Apple» sola sí cuenta.
  for (const sample of ['<link rel="apple-touch-icon" href="/icon.png">', '<meta name="apple-mobile-web-app-title" content="Loyvanta">',
    '<link rel="apple-touch-icon-precomposed">', '<meta name="apple-mobile-web-app-capable" content="yes">']) {
    assert.equal(brandMatch(sample), null, sample);
  }
  assert.ok(brandMatch('<link rel="apple-touch-icon"> Paga con Apple Pay'), "Apple Pay junto a un metadato");
});

test("el escáner detecta cada patrón prohibido", () => {
  for (const sample of ["Acceso a lounges", "Valet parking", "Personal Shopper", "preventa", "Private Shopping", "Parking VIP",
    "Sala VIP", "eventos exclusivos", "cupones exclusivos", "atención prioritaria", "1.5x de puntos", "gana 1,5 x",
    "Beneficio exclusivo", "promoción exclusiva", "MEMBRESÍA PREMIUM", "onboarding premium", "experiencia de lujo",
    "Gana el doble, sin esperar a subir de nivel", "exclusividad", "Exclusividad de marca", "PRÉMIUM", "membresía prémium",
    "lujoso", "tiendas lujosas", "artículos lujosos", "ecosistema Loyvanta", "la inteligencia en tiempo real de tu plaza",
    "Luxury Footwear Co.", "LUXURY"]) {
    assert.ok(NONEXISTENT_BENEFITS.some((re) => re.test(sample)), sample);
  }
  // Los identificadores de código no son textos: premiumBadge no cuenta (y ya se llama multiplierBadge).
  for (const sample of ["styles.premiumBadge", "premiumTier", "lujosamente", "exclusivamente", "luxuryFootwear"]) {
    assert.ok(!NONEXISTENT_BENEFITS.some((re) => re.test(sample)), sample);
  }
});

test("el nivel se explica por el saldo actual y los puntos no se anuncian con vencimiento", () => {
  const rule = "Tu nivel depende de tu saldo de puntos: Gold desde 5,000 y Platinum desde 15,000. Si canjeas y tu saldo baja del mínimo, tu nivel también baja.";
  assert.ok(read("../../marketing/emails/03-niveles.html").includes(rule));
  assert.ok(read("../../server/knowledge/niveles-y-puntos.md").includes(rule));
  const found = [];
  for (const file of userFacingFiles()) {
    read(file).split("\n").forEach((line, i) => {
      if (/nivel/i.test(line) && /acumulad/i.test(line)) found.push(`${file}:${i + 1}: nivel por puntos acumulados`);
      if (/vigencia de 365|365 días|vencen en \{|VENCEN EN/i.test(line)) found.push(`${file}:${i + 1}: vencimiento de puntos`);
    });
  }
  assert.deepEqual(found, []);
});

test("textos de bienvenida, Elite, directorio y paneles acordados", () => {
  assert.match(read("../../marketing/emails/01-bienvenida.html"), /Te damos la bienvenida a Loyvanta en tu plaza favorita/);
  const upsell = read("../../marketing/emails/04-upsell-elite.html");
  assert.equal(upsell.match(/¿Quieres que tus compras sumen el doble\?/g)?.length, 3);
  // Insignia «★ GANA {n}x» una sola vez por tienda, solo si n > 1 y con un decimal como máximo (helper compartido).
  const directory = read("../../mobile/src/screens/DirectoryScreen.tsx");
  assert.equal(directory.match(/multiplierBadge\(item\.pointsPerUnit\) && \(/g)?.length, 1);
  assert.doesNotMatch(directory, /en puntos|GANA \{|styles\.gana/);
  const home = read("../../mobile/src/screens/HomeScreen.tsx");
  assert.match(home, /hasMultiplier\(s\.pointsPerUnit\) && \([\s\S]{0,120}Gana \{formatMultiplier\(s\.pointsPerUnit\)\}x puntos/);
  assert.doesNotMatch(home, /pointsPerUnit \* 100/);
  for (const page of ["../app/miembro/dashboard/page.tsx", "../app/miembro/dashboard/directorio/page.tsx", "../app/admin/dashboard/locatarios/page.tsx"]) {
    const text = read(page);
    assert.match(text, /\{multiplierBadge\(s\.pointsPerUnit\) && \([\s\S]{0,200}\{multiplierBadge\(s\.pointsPerUnit\)\}/, page);
    assert.doesNotMatch(text, /GANAS|GANA \{s\.pointsPerUnit\}x/, page);
  }
  assert.match(read("../app/miembro/dashboard/MiembroShell.tsx"), />MI CUENTA</);
  const admin = read("../app/admin/dashboard/page.tsx");
  assert.match(admin, /"ALTA PARTICIPACIÓN"/);
  assert.doesNotMatch(admin, /ENGAGEMENT|REPORTE LISTO|Fin de Semana/);
  // Sin tarjetas de funciones que no existen ni enlaces rotos; el acceso rápido sí lleva a los reportes.
  assert.doesNotMatch(admin, /Importar Datos de Tráfico|integraciones API|\/admin\/dashboard\/ajustes/);
  assert.match(admin, /title="Reportes financieros"[\s\S]{0,120}href="\/admin\/dashboard\/reportes"/);
  assert.match(admin, /<Link href=\{href\}/);
  assert.doesNotMatch(read("../app/admin/dashboard/AdminShell.tsx"), /placeholder="Buscar/);
  assert.match(admin, /label="ACCESO RÁPIDO"\s+title="Reportes financieros"\s+description="Consulta el resumen financiero del programa\."/);
  for (const text of [admin, read("../app/admin/dashboard/AdminShell.tsx"), read("../app/miembro/dashboard/MiembroShell.tsx")]) {
    assert.doesNotMatch(text, /GESTIÓN PREMIUM|PREMIUM ELITE|ecosistema premium/);
  }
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
  assert.doesNotMatch(alta, /BENEFICIOS PLATINUM|VIP Special|Private Shopping|PLATINUM PARTNER|Loyvanta Malls|onboarding/);
  assert.match(alta, /ALTA DE LOCATARIO/);
  assert.match(alta, /integrar una nueva marca al programa de la plaza/);
  assert.match(alta, /para completar el alta\./);
  // Tuteo en todo el alta.
  assert.doesNotMatch(alta, /\b(Complete|Asegúrese|Defina|Ingrese|Seleccione)\b/);
  assert.doesNotMatch(read("../app/miembro/dashboard/page.tsx"), /acceso prioritario/);
  assert.doesNotMatch(read("../app/miembro/dashboard/directorio/page.tsx"), /beneficios exclusivos/);
  assert.match(read("../../server/knowledge/niveles-y-puntos.md"), /no dan beneficios propios/);
});

test("la membresía no vence: se muestra «Socio desde», nunca una fecha de vencimiento", () => {
  const MEMBERSHIP_EXPIRY = /válid[oa] (hasta|por un año)|VIGENTE HASTA/i;
  const found = [];
  for (const file of userFacingFiles()) {
    read(file).split("\n").forEach((line, i) => {
      if (MEMBERSHIP_EXPIRY.test(line)) found.push(`${file}:${i + 1}`);
    });
  }
  assert.deepEqual(found, []);
  for (const sample of ["Válido hasta marzo", "válida por un año", "VIGENTE HASTA"]) assert.match(sample, MEMBERSHIP_EXPIRY);
  for (const page of ["billetera", "campanas", "perfil"]) {
    const text = read(`../app/miembro/dashboard/${page}/page.tsx`);
    assert.match(text, /memberSinceLabel\(wallet\.memberSince\)/, page);
    assert.doesNotMatch(text, /wallet\.validUntil|>Vigencia</, page);
  }
  // «Socio desde» legible: /70 sobre verde y sobre blanco (pares en design/check-contrast.mjs).
  assert.match(read("../app/miembro/dashboard/billetera/page.tsx"), /text-white\/70">Socio desde/);
  assert.match(read("../app/miembro/dashboard/campanas/page.tsx"), /text-white\/70">SOCIO DESDE/);
  assert.match(read("../app/miembro/dashboard/perfil/page.tsx"), /text-mp-navy\/70">Socio desde/);
  const card = read("../../mobile/src/components/MembershipCard.tsx");
  assert.match(card, /Socio desde \{since\}/);
  assert.doesNotMatch(card, /validUntil/);
  assert.match(read("../../server/knowledge/faq-socios.md"), /La membresía es gratuita y no vence\./);
});

test("sin reseñas inventadas ni marcas reales en los datos de demostración", () => {
  const dashboard = read("../app/comercio/dashboard/page.tsx");
  assert.doesNotMatch(dashboard, /Rating de Marca|reseñas|analytics\.rating|reviewCount/);
  const seed = read("../../server/prisma/seed.ts");
  assert.match(seed, /rating: null,\s+reviewCount: null,/);
  assert.doesNotMatch(seed, /rating: \d|reviewCount: \d/);
  assert.doesNotMatch(seed, /Saint Laurent|Zara|ZARA|Skyline|Gift Card|ecosistema/);
  assert.match(seed, /"10% en tu siguiente compra"/);
  assert.match(seed, /perks: "Envío a domicilio"/);
  assert.doesNotMatch(seed, /Reserva en línea|Cashback|TAEO|Tarjeta de regalo/);
  // Tiendas, cupones y movimientos de la demo con nombres ficticios en español.
  assert.doesNotMatch(seed, /Luxe & Co|Urban Deco|Glow Beauty|Tech Hub|Velvet|Artisan|Grand Cinema|Brew Bar|Maison|Atelier|Footwear|Bakery|Ltd\.|\boff"|Plaza Admin/);
  assert.match(seed, /name: "Raíz Bienestar"/);
  assert.match(seed, /title: "\$50 de descuento",\s+description: "En compras desde \$500 en Nativa Moda",\s+type: "DISCOUNT"/);
  assert.match(seed, /title: "Cupón de \$100"/);
  assert.doesNotMatch(read("../app/comercio/dashboard/perfil/page.tsx"), /Reserva en línea/);
  assert.doesNotMatch(read("../../mobile/src/components/CouponCard.tsx"), /"Cashback"/);
  const email = read("../../marketing/emails/02-activacion.html");
  assert.doesNotMatch(email, /Saint Laurent|Zara/);
  for (const spec of ["02-miembro", "04-canjes"]) {
    const text = read(`../e2e/${spec}.spec.ts`);
    assert.doesNotMatch(text, /10 % en tu siguiente compra/, spec);
  }
});
