// Genera los íconos y la imagen de inicio desde la marca de web/app/icon.svg.
// Uso, con Playwright instalado en web/: node scripts/render-icons.cjs
const { createRequire } = require("node:module");
const { join } = require("node:path");
const { color } = require("../../design/tokens.json");
const { chromium } = createRequire(join(__dirname, "../../web/package.json"))("@playwright/test");

const assets = join(__dirname, "../assets");
const mark = (line, dot) =>
  `<path d="M22 16v28h20" fill="none" stroke="${line}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="44" cy="20" r="5" fill="${dot}"/>`;
const brand = mark(color.onPrimary, color.secondary);
// La marca centrada: ocupa el 58 % del lienzo para que Android pueda recortarlo en círculo.
const SAFE = "-6.25 -10 80 80";

const images = [
  // App Store no acepta transparencia y recorta las esquinas por su cuenta.
  { file: "icon.png", size: 1024, viewBox: "1.75 -2 64 64", background: color.primary, svg: brand },
  { file: "favicon.png", size: 48, viewBox: "1.75 -2 64 64", background: color.primary, svg: brand },
  { file: "android-icon-foreground.png", size: 1024, viewBox: SAFE, svg: brand },
  { file: "android-icon-monochrome.png", size: 1024, viewBox: SAFE, svg: mark("#FFFFFF", "#FFFFFF") },
  { file: "splash-icon.png", size: 1024, viewBox: SAFE, svg: brand },
];

(async () => {
  const browser = await chromium.launch();
  for (const { file, size, viewBox, background = "transparent", svg } of images) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(
      `<style>body{margin:0;background:${background}}svg{display:block}</style><svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${viewBox}">${svg}</svg>`
    );
    await page.screenshot({ path: join(assets, file), omitBackground: background === "transparent" });
    await page.close();
  }
  await browser.close();
})();
