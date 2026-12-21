import fs from "fs";
import path from "path";
import { Role } from "../types";

// Retrieval over the program's knowledge base (server/knowledge/*.md).
// BM25 keyword search: no extra infrastructure, deterministic, easy to inspect.
// When the corpus grows, swap `search` for embeddings + pgvector; the tool contract stays the same.

export interface Chunk {
  docId: string;
  title: string;
  heading: string;
  text: string;
  roles: Role[];
}

export interface SearchResult extends Chunk {
  score: number;
}

const KNOWLEDGE_DIR = path.join(__dirname, "..", "..", "knowledge");

const STOPWORDS = new Set(
  (
    "a al algo como con cual cuales cuando de del desde donde el ella en es esa ese esta este hay la las le les lo los " +
    "mas me mi mis muy no o para pero por que se si sin sobre su sus te tengo tiene tu tus un una uno unos y ya yo " +
    "cuanto cuantos cuanta cuantas puedo hago hacer"
  ).split(" ")
);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
    .map(stem);
}

// Very light Spanish stemming: plural and common suffixes, so "puntos" matches "punto".
function stem(token: string) {
  if (token.length > 5 && token.endsWith("es")) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith("s")) return token.slice(0, -1);
  return token;
}

const ROLE_ALIASES: Record<string, Role> = { user: "user", admin: "admin", retailer: "retailer" };

export function parseDocument(raw: string): Chunk[] {
  const match = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) throw new Error("Knowledge document is missing its front matter");
  const meta = Object.fromEntries(
    match[1].split("\n").map((line) => {
      const i = line.indexOf(":");
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
    })
  );
  const roles = (meta.roles ?? "")
    .split(",")
    .map((r: string) => ROLE_ALIASES[r.trim()])
    .filter(Boolean);

  // One chunk per "# " section keeps each retrieved passage short and on-topic.
  return match[2]
    .split(/^# /m)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((section) => {
      const [heading, ...rest] = section.split("\n");
      return { docId: meta.id, title: meta.title, heading: heading.trim(), text: rest.join("\n").trim(), roles };
    });
}

export class KnowledgeBase {
  private docs: { chunk: Chunk; tf: Map<string, number>; length: number }[];
  private df = new Map<string, number>();
  private avgLength: number;

  constructor(chunks: Chunk[]) {
    this.docs = chunks.map((chunk) => {
      const tokens = tokenize(`${chunk.title} ${chunk.heading} ${chunk.heading} ${chunk.text}`);
      const tf = new Map<string, number>();
      for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      return { chunk, tf, length: tokens.length };
    });
    this.avgLength = this.docs.reduce((s, d) => s + d.length, 0) / Math.max(this.docs.length, 1);
  }

  static fromDirectory(dir = KNOWLEDGE_DIR) {
    const chunks = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".md"))
      .sort()
      .flatMap((f) => parseDocument(fs.readFileSync(path.join(dir, f), "utf8")));
    return new KnowledgeBase(chunks);
  }

  search(query: string, role: Role, limit = 3): SearchResult[] {
    const k1 = 1.2;
    const b = 0.75;
    const n = this.docs.length;
    const terms = [...new Set(tokenize(query))];

    return this.docs
      .filter((d) => d.chunk.roles.includes(role))
      .map((d) => {
        let score = 0;
        for (const term of terms) {
          const freq = d.tf.get(term);
          if (!freq) continue;
          const df = this.df.get(term) ?? 0;
          const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
          score += idf * ((freq * (k1 + 1)) / (freq + k1 * (1 - b + (b * d.length) / this.avgLength)));
        }
        return { ...d.chunk, score };
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }
}

let shared: KnowledgeBase | null = null;
export function knowledgeBase() {
  shared ??= KnowledgeBase.fromDirectory();
  return shared;
}
