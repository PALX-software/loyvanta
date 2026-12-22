/**
 * Destructive scripts must never connect to the shared Supabase database.
 * Keep the allow-list explicit so a typo cannot reset the Zeqhora schema.
 */
export function assertLocalDatabaseUrl(raw: string | undefined, database: "loyvanta" | "loyvanta_test" | "loyvanta_eval" | "loyvanta_e2e") {
  let url: URL;
  try {
    if (!raw) throw new Error();
    url = new URL(raw);
  } catch {
    throw new Error("A local PostgreSQL DATABASE_URL is required.");
  }
  const schema = url.searchParams.get("schema") ?? "public";
  if (!["postgresql:", "postgres:"].includes(url.protocol)
    || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    || url.pathname !== `/${database}`
    || schema !== "public") {
    throw new Error(`Refusing destructive operation: only the local ${database} database (public schema) is allowed.`);
  }
}
