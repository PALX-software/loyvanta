// Isolated ports and database for the e2e suite, so it never touches dev data
// or servers already running on 3000/4000.
export const E2E_API_URL = process.env.E2E_API_URL ?? "http://localhost:4100";
export const E2E_WEB_URL = process.env.E2E_WEB_URL ?? "http://localhost:3100";
export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? "postgresql://loyvanta:loyvanta@localhost:5432/loyvanta_e2e?schema=public";

// The API migrates and reseeds this database (server/prisma/seed.ts deletes all
// rows first), so refuse anything but a local loyvanta_e2e before starting.
{
  const url = new URL(E2E_DATABASE_URL);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.pathname !== "/loyvanta_e2e") {
    throw new Error("E2E_DATABASE_URL must point to the local loyvanta_e2e database.");
  }
}
