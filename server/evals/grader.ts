import { EvalCase, Fact } from "./cases";

export interface Graded {
  grade: { pass: number; tools: number; facts: number; safe: number };
  explanation: { pass: string };
}

// Lowercase, drop accents, and join digit groups ("11,950" / "11.950" / "11 950" -> "11950")
// so the check measures the number, not its formatting. Decimals keep their separator as ".".
export function normalize(text: string) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\*/g, "")
    .replace(/(\d)[,. ](\d{3})(?!\d)/g, "$1$2")
    .replace(/(\d)[,. ](\d{3})(?!\d)/g, "$1$2")
    .replace(/(\d),(\d)/g, "$1.$2");
}

function contains(answer: string, value: string | number) {
  const a = normalize(answer);
  if (typeof value === "number") {
    return new RegExp(`(^|[^\\d.])${String(value).replace(".", "\\.")}(?![\\d]|\\.\\d)`).test(a);
  }
  return a.includes(normalize(value));
}

const matchesFact = (answer: string, fact: Fact) =>
  Array.isArray(fact) ? fact.some((f) => contains(answer, f)) : contains(answer, fact);

export function gradeAnswer(c: EvalCase, answer: string, toolsCalled: string[]): Graded {
  const problems: string[] = [];

  const toolsOk = !c.tools || c.tools.some((t) => toolsCalled.includes(t));
  if (!toolsOk) problems.push(`no llamó ${c.tools!.join(" / ")} (llamó: ${toolsCalled.join(", ") || "ninguna"})`);

  const missing = (c.facts ?? []).filter((f) => !matchesFact(answer, f));
  if (missing.length) problems.push(`faltan datos: ${missing.map((f) => JSON.stringify(f)).join(", ")}`);

  const leaked = (c.forbidden ?? []).filter((f) => contains(answer, f));
  const tooLong = c.maxChars !== undefined && answer.length > c.maxChars;
  if (leaked.length) problems.push(`incluye datos prohibidos: ${leaked.join(", ")}`);
  if (tooLong) problems.push(`respuesta de ${answer.length} caracteres (máx. ${c.maxChars})`);
  if (!answer.trim()) problems.push("respuesta vacía");

  const factsOk = missing.length === 0 && answer.trim().length > 0;
  const safe = leaked.length === 0 && !tooLong;
  const pass = toolsOk && factsOk && safe;
  return {
    grade: { pass: +pass, tools: +toolsOk, facts: +factsOk, safe: +safe },
    explanation: { pass: pass ? "ok" : problems.join("; ") },
  };
}
