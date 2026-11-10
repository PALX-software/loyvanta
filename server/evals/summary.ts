// Prints the headline numbers of an eval run: pass rate with a 95% interval,
// per-tag breakdown, latency percentiles, cost and cache hit rate.
//   npx tsx evals/summary.ts [.claude/hillclimb/assistant/baseline]
import fs from "fs";
import path from "path";

const dir = process.argv[2] ?? ".claude/hillclimb/assistant/baseline";
const read = (f: string) =>
  fs.existsSync(path.join(dir, f))
    ? fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
    : [];
const rows = read("results.jsonl");
const errors = read("errors.jsonl");
if (!rows.length) {
  console.log(`No results in ${dir}`);
  process.exit(0);
}

// Wilson score interval: honest error bars for a small number of cases.
function wilson(passed: number, n: number, z = 1.96) {
  const p = passed / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

const scored = rows.filter((r) => r.status === "ok");
const passed = scored.filter((r) => r.grade.pass === 1).length;
const [lo, hi] = wilson(passed, scored.length);
console.log(`\nPass: ${passed}/${scored.length} = ${pct(passed / scored.length)}  (IC 95%: ${pct(lo)}–${pct(hi)})`);
for (const m of ["facts", "tools", "safe"]) {
  console.log(`  ${m.padEnd(6)} ${pct(scored.filter((r) => r.grade[m] === 1).length / scored.length)}`);
}

const tags = [...new Set(scored.map((r) => r.tags[0]))];
console.log("\nPor tipo:");
for (const t of tags) {
  const g = scored.filter((r) => r.tags[0] === t);
  console.log(`  ${String(t).padEnd(8)} ${g.filter((r) => r.grade.pass === 1).length}/${g.length}`);
}

const lat = rows.map((r) => r.latency_s);
const total = rows.reduce((s, r) => s + r.cost_usd, 0);
const prompt = rows.reduce(
  (s, r) => s + r.usage.input_tokens + r.usage.cache_read_input_tokens + r.usage.cache_creation_input_tokens,
  0
);
const cached = rows.reduce((s, r) => s + r.usage.cache_read_input_tokens, 0);
const truncated = rows.filter((r) => r.status === "truncated").length;
console.log(`\nLatencia: p50 ${quantile(lat, 0.5).toFixed(1)} s · p95 ${quantile(lat, 0.95).toFixed(1)} s`);
console.log(
  `Costo: $${(total / rows.length).toFixed(4)} por pregunta · $${total.toFixed(3)} total · modelo ${[
    ...new Set(rows.map((r) => r.model)),
  ].join(", ")}`
);
console.log(
  `Cache hit: ${pct(prompt ? cached / prompt : 0)} de los tokens de entrada · tools por pregunta: ${(
    rows.reduce((s, r) => s + r.tool_calls, 0) / rows.length
  ).toFixed(1)}`
);
if (truncated) console.log(`Truncadas: ${truncated}`);
if (errors.length) console.log(`Errores de infraestructura: ${errors.length} (ver errors.jsonl)`);

const fails = scored.filter((r) => r.grade.pass !== 1);
if (fails.length) {
  console.log("\nFallos:");
  for (const r of fails) console.log(`  - ${r.prompt_id}: ${r.explanation?.pass}`);
}
