import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { assertPublicReleaseReady } from "./public-release.mjs";

const app = "app";
const out = "out";
const routes = [];

function discover(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      discover(path);
    } else if (entry.name === "page.tsx") {
      routes.push(relative(app, dir));
    }
  }
}

function verify(path) {
  let stat;
  try {
    stat = statSync(path);
  } catch {
    throw new Error(`Missing exported file: ${path}`);
  }
  if (!stat.isFile() || stat.size === 0) {
    throw new Error(`Empty or invalid exported file: ${path}`);
  }
}

discover(app);
if (!routes.length) throw new Error("No routes found");
for (const route of routes) {
  // Dynamic segments and route groups need an explicit export mapping.
  if (route.split(/[\\/]/).some((part) => part.startsWith("@") || ["[", "]", "(", ")"].some((mark) => part.includes(mark)))) {
    throw new Error(`Static verification needs a route mapping for ${route}`);
  }
  verify(join(out, route, "index.html"));
}
verify(join(out, "404.html"));
console.log(`Verified ${routes.length} exported pages and the 404 page.`);

// Producción: sin datos pendientes en el Aviso de privacidad (ver scripts/public-release.mjs).
assertPublicReleaseReady(out);
