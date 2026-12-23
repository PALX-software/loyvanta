import assert from "node:assert/strict";
import { test } from "node:test";
import { hourlyBuckets, peakVisits } from "../app/admin/dashboard/hourlyBuckets.ts";

test("la afluencia cubre las 24 horas: horas impares y de madrugada cuentan", () => {
  const traffic = [
    { hour: 9, visits: 5 },
    { hour: 13, visits: 40 },
    { hour: 21, visits: 7 },
    { hour: 23, visits: 3 },
    { hour: 1, visits: 2 },
    { hour: 8, visits: 1 },
  ];
  const buckets = hourlyBuckets(traffic);
  assert.equal(buckets.length, 12);
  assert.equal(buckets.reduce((sum, b) => sum + b.visits, 0), 58);
  assert.deepEqual(buckets.find((b) => b.start === 8), { start: 8, visits: 6 });
  assert.deepEqual(buckets.find((b) => b.start === 22), { start: 22, visits: 3 });
  assert.deepEqual(buckets.find((b) => b.start === 0), { start: 0, visits: 2 });
});

test("el pico se calcula sobre todas las horas (una hora impar puede ser el pico)", () => {
  const buckets = hourlyBuckets([{ hour: 10, visits: 10 }, { hour: 13, visits: 30 }]);
  assert.equal(peakVisits(buckets), 30);
  assert.equal(buckets.find((b) => b.visits === 30).start, 12);
  assert.equal(peakVisits(hourlyBuckets([])), 0);
});

test("ignora horas fuera de rango", () => {
  assert.equal(hourlyBuckets([{ hour: 24, visits: 9 }, { hour: -1, visits: 9 }]).reduce((s, b) => s + b.visits, 0), 0);
});
