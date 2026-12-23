import assert from "node:assert/strict";
import { test } from "node:test";
import { withIva } from "../app/components/landing/styles.ts";

test("precio con IVA exacto (16 %) en centavos", () => {
  assert.equal(withIva(290), "$336.40");
  assert.equal(withIva(590), "$684.40");
  assert.equal(withIva(1990), "$2,308.40");
  assert.equal(withIva(230), "$266.80");
  assert.equal(withIva(470), "$545.20");
  assert.equal(withIva(1590), "$1,844.40");
});
