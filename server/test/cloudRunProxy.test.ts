import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDb } from "./helpers";

// En Cloud Run el Google Front End agrega la IP real del cliente al final de
// X-Forwarded-For; lo que mande el cliente queda a la izquierda. Con trust proxy = 1 (el
// valor de producción de app.ts) los límites por IP deben usar la última entrada.
describe("IP del cliente detrás de Cloud Run (producción)", () => {
  let disconnect: (() => Promise<void>) | undefined;

  beforeEach(async () => {
    await resetDb();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CLIENT_URL", "https://loyvanta.zeqhora.com");
    vi.stubEnv("LOGIN_MAX_FAILURES_PER_IP", "3");
    vi.resetModules();
  });
  afterEach(async () => {
    await disconnect?.();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function productionApp() {
    const [{ default: app }, { prisma }] = await Promise.all([import("../src/app"), import("../src/lib/prisma")]);
    disconnect = () => prisma.$disconnect();
    return app;
  }

  it("confía en un solo salto", async () => {
    expect((await productionApp()).get("trust proxy")).toBe(1);
  });

  it("cuenta los intentos por la IP que agrega Google aunque el cliente falsifique las anteriores", async () => {
    const app = await productionApp();
    const login = (forwardedFor: string) =>
      request(app).post("/retailer/auth/login").set("X-Forwarded-For", forwardedFor)
        .send({ email: "nadie@test.com", password: "mala" });

    for (let i = 0; i < 3; i++) {
      expect((await login(`10.0.0.${i}, 203.0.113.50`)).status).toBe(401);
    }
    // Otra IP falsificada a la izquierda no reinicia el contador de la IP real.
    expect((await login("192.0.2.99, 203.0.113.50")).status).toBe(429);
    // La IP real que aparece a la izquierda (falsificada) no hereda el bloqueo.
    expect((await login("203.0.113.50, 198.51.100.8")).status).toBe(401);
  });
});
