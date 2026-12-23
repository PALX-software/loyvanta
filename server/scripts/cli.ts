// Shared helpers for the operator scripts (superadmin:create, plaza:create, plaza:suspend).
import "dotenv/config";

export interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
}

export const consoleIo: Io = { out: (l) => console.log(l), err: (l) => console.error(l) };

/** --key value pairs and bare --flags. */
export function parseArgs(argv: string[]) {
  const values: Record<string, string> = {};
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw new Error(`Argumento inesperado: ${arg}`);
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) flags.add(key);
    else {
      values[key] = next;
      i++;
    }
  }
  return { values, flags };
}

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/**
 * Refuses a non-local database unless --production was given explicitly, so an operator
 * cannot change production by running a command with the wrong .env loaded.
 */
export function assertTargetDatabase(raw: string | undefined, production: boolean) {
  let url: URL;
  try {
    url = new URL(raw ?? "");
  } catch {
    throw new Error("Falta DATABASE_URL.");
  }
  const local = LOCAL_HOSTS.includes(url.hostname);
  if (!local && !production) {
    throw new Error(`DATABASE_URL apunta a ${url.hostname}, que no es una base local. Si de verdad es producción, agrega --production.`);
  }
  return { host: url.hostname, local };
}
