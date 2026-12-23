// Exercise the consumers of the three scoped npm overrides after dependency updates.
// Run with the same Node 22 version used by CI.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createRequire } = require("node:module");
const { dirname, join } = require("node:path");

test("Xcode project tooling can read and write an XML property list", () => {
  const xcodeRequire = createRequire(require.resolve("xcode"));
  const plist = xcodeRequire("simple-plist");
  const data = {
    CFBundleDisplayName: "Loyvanta",
    UIRequiresFullScreen: true,
    CFBundleURLTypes: [{ CFBundleURLSchemes: ["loyvanta"] }],
    Label: "Membresía & puntos",
  };
  assert.deepEqual(plist.parse(plist.stringify(data)), data);
});

test("Expo fingerprint respects ignore patterns and their exceptions", () => {
  const root = dirname(require.resolve("@expo/fingerprint"));
  const { isIgnoredPath } = require(join(root, "utils", "Path.js"));
  const patterns = ["build/**", "!build/config.json"];
  assert.equal(isIgnoredPath("build/output.js", patterns), true);
  assert.equal(isIgnoredPath("build/config.json", patterns), false);
  assert.equal(isIgnoredPath("src/index.ts", patterns), false);
});

test("SVG CSS selection supports classes, attributes and negation", () => {
  const svgRequire = createRequire(require.resolve("react-native-svg"));
  const { is } = svgRequire("css-select");
  const shape = { type: "tag", name: "rect", attribs: { class: "card", fill: "gold" } };
  assert.equal(is(shape, 'rect.card[fill="gold"]:not(.inactive)'), true);
  assert.equal(is(shape, "rect.inactive"), false);
});
