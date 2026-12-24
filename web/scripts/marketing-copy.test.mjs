// Textos públicos y de la app que no deben prometer lo que el producto no tiene (PROFECO).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
// Lo que ve un socio en la web, la app, los correos y el asistente.
const MEMBER_ROOTS = ["../app/miembro", "../../mobile/src", "../../marketing/emails"];
const MEMBER_FILES = ["../../server/knowledge/faq-socios.md", "../../server/knowledge/niveles-y-puntos.md", "../../server/knowledge/cupones-y-promociones.md"];

function memberFiles() {
  const files = [...MEMBER_FILES];
  const walk = (dir) => {
    for (const entry of readdirSync(new URL(dir, import.meta.url), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (/\.(tsx?|md|html)$/.test(entry.name)) files.push(path);
    }
  };
  for (const root of MEMBER_ROOTS) walk(root);
  return files;
}

test("el socio no paga nada: ni suscripción, ni precio, ni forma de pago en lo que ve", () => {
  const files = memberFiles();
  for (const expected of ["MiembroShell.tsx", "ProfileScreen.tsx", "03-niveles.html", "faq-socios.md"]) {
    assert.ok(files.some((f) => f.endsWith(expected)), expected);
  }
  const banned = /\belite\b|suscrib|suscripci[oó]n|\$\s?(199|230\.84)\b|(MXN|pesos) al mes|IVA incluido|forma de pago|continuar pago|Mercado Pago|\bStripe\b|tarjeta de (crédito|débito)|\/checkout\b/i;
  // Excepciones: darse de baja de los correos y la regla escrita en su README.
  const exceptions = />Cancelar suscripción a estos correos<|El socio no paga nada: ningún correo a socios ofrece una suscripción\./;
  // El asistente aclara de quién es la suscripción para poder negarla.
  const allowed = "Loyvanta no tiene costo para los socios: no pagas por tu cuenta, tus puntos ni tus cupones, y no hay suscripción para socios. Loyvanta Elite es la suscripción de los locatarios y las plazas, no de los socios.";
  const found = [];
  for (const file of files) {
    read(file).split("\n").forEach((line, i) => {
      if (line.trim() !== allowed && banned.test(line.replace(exceptions, ""))) found.push(`${file}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(found, []);
  assert.ok(read("../../server/knowledge/faq-socios.md").includes(allowed));
  for (const sample of ["Loyvanta Elite", "Suscribirme con tarjeta", "/member/elite/checkout", "★ SUSCRIPCIÓN MENSUAL",
    "Doble de puntos por $199 MXN al mes, IVA incluido", "Continuar pago", "Elegir otra forma de pago"]) assert.match(sample, banned);
});

test("los planes del asistente son los que publica la página, con IVA bien calculado", () => {
  const pricing = read("../app/lib/plans.ts");
  const knowledge = read("../../server/knowledge/loyvanta-elite.md");
  // Solo para locatarios y administradores: el asistente del socio no la consulta.
  assert.match(knowledge, /^roles: admin, retailer$/m);
  const charged = read("../../server/src/lib/businessPlans.ts").replaceAll("_", "");
  const plans = [...pricing.matchAll(/name: "(Plan [^"]+)",[\s\S]*?monthly: (\d+),\s+annualTotal: (\d+),/g)];
  assert.equal(plans.length, 3);
  for (const [, name, monthly, annual] of plans) {
    const mxn = (n, digits = 0) => `$${n.toLocaleString("es-MX", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
    const line = knowledge.split("\n").find((l) => l.startsWith(`- ${name},`));
    assert.ok(line?.includes(`${mxn(Number(monthly))} MXN + IVA (${mxn((Number(monthly) * 116) / 100, 2)} con IVA)`), name);
    assert.ok(knowledge.includes(`${name} ${mxn(Number(annual))}`), `${name} anual`);
    // La API cobra exactamente estos precios.
    assert.ok(charged.includes(`{ MONTHLY: ${monthly}00, ANNUAL: ${annual}00 }`), `${name} en la API`);
  }
  assert.doesNotMatch(knowledge, /230\.84|\$199/);
});

test("precios anuales con el total con IVA y regla de puntos fijada por la plaza", () => {
  const pricing = read("../app/components/landing/Pricing.tsx");
  assert.match(pricing, /MXN \+ IVA al mes \(pago anual\)/);
  assert.match(pricing, /MXN \+ IVA al año \(\$\{withIva\(plan\.annualTotal\)\} con IVA\) · ahorras/);
  const plans = read("../app/lib/plans.ts");
  assert.match(plans, /Puntos por cada peso de compra, según la regla que fija tu plaza/);
  assert.doesNotMatch(plans, /configurables por local/);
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
// beneficios propios.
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
  // La cuenta del socio no es una membresía premium o de lujo.
  /\bpr[eé]mium\b/i,
  /\bluj(o|os[oa]s?)\b/i,
  /\bluxury\b/i,
  // El panel muestra lo registrado en la plaza, no un «ecosistema» ni análisis en tiempo real.
  /\becosistema\b/i,
  /inteligencia en tiempo real/i,
  // Frase ya retirada.
  /sin esperar a subir de nivel/i,
];
// Excepciones mínimas, línea por línea:
// - el alta de locatarios ofrece 1.5x como multiplicador de puntos de la tienda (función real).
const ALLOWED_LINES = new Set([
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
  for (const expected of ["03-niveles.html", "niveles-y-puntos.md", "app.json", "seed.ts", "DirectoryScreen.tsx", "Pricing.tsx", "assistant/tools.ts"]) {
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

test("textos de bienvenida, directorio y paneles acordados", () => {
  assert.match(read("../../marketing/emails/01-bienvenida.html"), /Te damos la bienvenida a Loyvanta en tu plaza favorita/);
  // Insignia «Gana {n}x» una sola vez por tienda, solo si n > 1 y con un decimal como máximo (helper compartido).
  const directory = read("../../mobile/src/screens/DirectoryScreen.tsx");
  assert.equal(directory.match(/multiplierBadge\(item\.pointsPerUnit\) && \(/g)?.length, 1);
  assert.doesNotMatch(directory, /en puntos|GANA \{|styles\.gana/);
  const home = read("../../mobile/src/screens/HomeScreen.tsx");
  assert.match(home, /hasMultiplier\(s\.pointsPerUnit\) && \([\s\S]{0,120}Gana \{formatMultiplier\(s\.pointsPerUnit\)\}x puntos/);
  assert.doesNotMatch(home, /pointsPerUnit \* 100/);
  for (const page of ["../app/miembro/dashboard/directorio/page.tsx", "../app/admin/dashboard/locatarios/page.tsx"]) {
    const text = read(page);
    assert.match(text, /\{multiplierBadge\(s\.pointsPerUnit\) && \([\s\S]{0,200}\{multiplierBadge\(s\.pointsPerUnit\)\}/, page);
    assert.doesNotMatch(text, /GANAS|G[Aa][Nn][Aa] \{s\.pointsPerUnit\}x/, page);
  }
  const admin = read("../app/admin/dashboard/page.tsx");
  // Los locales desactivados no «solicitaron» nada y las visitas son compras y check-ins registrados, no tráfico medido.
  assert.doesNotMatch(admin, /Solicitó unirse|NUEVA SOLICITUD|Tráfico peatonal|saturación/);
  assert.doesNotMatch(admin, /ENGAGEMENT|REPORTE LISTO|Fin de Semana/);
  // Sin tarjetas de funciones que no existen ni enlaces rotos; el acceso rápido sí lleva a los reportes.
  assert.doesNotMatch(admin, /Importar Datos de Tráfico|integraciones API|\/admin\/dashboard\/ajustes/);
  assert.match(admin, /title="Reportes"\s+description="Puntos emitidos, canjeados y en circulación\."\s+href="\/admin\/dashboard\/reportes"/);
  assert.match(admin, /<Link href=\{href\}/);
  assert.doesNotMatch(read("../app/admin/dashboard/AdminShell.tsx"), /placeholder="Buscar/);
  for (const text of [admin, read("../app/admin/dashboard/AdminShell.tsx"), read("../app/miembro/dashboard/MiembroShell.tsx")]) {
    assert.doesNotMatch(text, /GESTIÓN PREMIUM|PREMIUM ELITE|ecosistema premium/);
  }
});

test("correos: solo funciones reales y razón social", () => {
  const niveles = read("../../marketing/emails/03-niveles.html");
  assert.match(niveles, /Desde 5,000 puntos/);
  assert.match(niveles, /Desde 15,000 puntos/);
  assert.doesNotMatch(niveles, /cupones exclusivos|eventos|sala/i);
  for (const name of ["01-bienvenida", "02-activacion", "03-niveles"]) {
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
  assert.match(alta, /title="Registrar locatario"/);
  // Solo se piden datos que se guardan: la API no recibe teléfono del representante.
  assert.doesNotMatch(alta, /Teléfono/);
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
  for (const page of ["billetera", "perfil"]) {
    const text = read(`../app/miembro/dashboard/${page}/page.tsx`);
    assert.match(text, /memberSinceLabel\(wallet\??\.memberSince\)/, page);
    assert.doesNotMatch(text, /wallet\.validUntil|>Vigencia</, page);
  }
  // «Socio desde» legible: pares de tokens comprobados en design/check-contrast.mjs.
  assert.match(read("../app/miembro/dashboard/billetera/page.tsx"), /text-lv-on-primary-container">Socio desde/);
  assert.match(read("../app/miembro/dashboard/perfil/page.tsx"), /text-lv-on-surface-variant">Socio desde/);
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
