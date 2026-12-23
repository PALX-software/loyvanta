import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { ApiContainer, type Env } from "../src/index";

const UNAVAILABLE = "La API no está disponible en este momento. Intenta de nuevo en unos minutos.";
const IMAGE = "registry.example.invalid/loyvanta-api:v2";

const secrets = {
  DATABASE_URL: "postgresql://loyvanta_api.ref:fixture-pass@pooler.example.invalid:5432/postgres?schema=loyvanta&sslmode=require",
  JWT_SECRET: "fixture-jwt-secret-for-tests-only-0123456789",
};
const vars = { NODE_ENV: "production", CLIENT_URL: "https://loyvanta.zeqhora.com", IMAGE_STORAGE: "disabled" };

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

interface FakeOptions {
  running?: boolean;
  currentImage?: string;
  /** Respuesta de /health; por defecto 200. */
  health?: () => Promise<Response>;
  /** Respuesta del contenedor para las demás rutas. */
  handler?: (request: Request) => Promise<Response>;
  /** Si es true, el contenedor se detiene justo después de start(). */
  diesOnStart?: boolean;
}

class FakeContainer {
  running: boolean;
  images = { api: IMAGE };
  currentImage: string;
  started: { image: string; env: Record<string, string> }[] = [];
  signals: number[] = [];
  destroyed = 0;
  forwarded: Request[] = [];
  private exit = deferred();

  constructor(private options: FakeOptions = {}) {
    this.running = options.running ?? false;
    this.currentImage = options.currentImage ?? "";
  }

  start(opts: { image: string; env: Record<string, string> }) {
    this.started.push({ image: opts.image, env: opts.env });
    this.currentImage = opts.image;
    this.exit = deferred();
    this.running = !this.options.diesOnStart;
  }
  monitor() { return this.exit.promise; }
  async setInactivityTimeout() {}
  async inspect() { return { image: this.currentImage }; }
  signal(signal: number) {
    this.signals.push(signal);
    this.running = false;
    this.exit.resolve();
  }
  async destroy() { this.destroyed++; this.running = false; }
  getTcpPort() {
    return {
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(String(input), init);
        if (new URL(request.url).pathname === "/health" && request.method === "GET" && !(input instanceof Request)) {
          return this.options.health ? this.options.health() : new Response("{}", { status: 200 });
        }
        this.forwarded.push(request);
        return this.options.handler ? this.options.handler(request) : new Response("ok", { status: 200 });
      },
    };
  }
}

class FakeStorage {
  data = new Map<string, unknown>();
  async get<T>(key: string) { return this.data.get(key) as T | undefined; }
  async put(key: string, value: unknown) { this.data.set(key, value); }
}

function makeObject(
  container: FakeContainer | undefined,
  env: Record<string, unknown> = { ...vars, ...secrets },
  storage: FakeStorage = new FakeStorage(),
) {
  const ctx = {
    container,
    storage,
    blockConcurrencyWhile: async <T>(fn: () => Promise<T>) => fn(),
  } as unknown as DurableObjectState;
  return new ApiContainer(ctx, env as unknown as Env);
}

const req = (path = "/stores", init?: RequestInit) =>
  new Request(`https://api.loyvanta.com.mx${path}`, { headers: { "cf-connecting-ip": "203.0.113.7" }, ...init });

// Node exige `duplex: "half"` para cuerpos en streaming; el runtime de Workers no.
const NodeRequest = globalThis.Request;
class StreamingRequest extends NodeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(input, init?.body ? ({ ...init, duplex: "half" } as RequestInit) : init);
  }
}
beforeEach(() => { vi.stubGlobal("Request", StreamingRequest); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("ApiContainer (Durable Object)", () => {
  it("las peticiones concurrentes comparten un solo arranque", async () => {
    const gate = deferred();
    let probes = 0;
    const container = new FakeContainer({ health: async () => { probes++; await gate.promise; return new Response("{}"); } });
    const object = makeObject(container);
    const pending = [object.fetch(req()), object.fetch(req()), object.fetch(req())];
    await new Promise((r) => setTimeout(r, 10));
    gate.resolve();
    const responses = await Promise.all(pending);
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(container.started).toHaveLength(1);
    expect(probes).toBe(1);
    expect(container.forwarded).toHaveLength(3);
    // Ya listo: la siguiente petición no vuelve a arrancar ni a comprobar /health.
    expect((await object.fetch(req())).status).toBe(200);
    expect(container.started).toHaveLength(1);
    expect(probes).toBe(1);
  });

  it("pasa al contenedor DATABASE_URL con el presupuesto de conexiones", async () => {
    const container = new FakeContainer();
    await makeObject(container).fetch(req());
    const url = new URL(container.started[0].env.DATABASE_URL);
    expect(url.searchParams.get("connection_limit")).toBe("2");
    expect(url.searchParams.get("pool_timeout")).toBe("10");
  });

  it("si el arranque falla responde 503 genérico, espera el enfriamiento y luego reintenta", async () => {
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const container = new FakeContainer({ diesOnStart: true });
    const object = makeObject(container);

    const body = JSON.stringify({ password: "fixture-body" });
    const first = req("/auth/login", { method: "POST", body, headers: { "cf-connecting-ip": "203.0.113.7" } });
    const response = await object.fetch(first);
    expect(response.status).toBe(503);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toEqual({ error: UNAVAILABLE });
    // El cuerpo no se leyó ni se reenvió a ningún lado.
    expect(first.bodyUsed).toBe(false);
    expect(container.forwarded).toHaveLength(0);
    expect(container.started).toHaveLength(1);
    for (const call of errors.mock.calls) {
      expect(call.join(" ")).not.toContain("fixture-pass");
      expect(call.join(" ")).not.toContain("fixture-body");
    }

    // Dentro del enfriamiento no se reintenta.
    expect((await object.fetch(req())).status).toBe(503);
    expect(container.started).toHaveLength(1);

    // Pasado el enfriamiento, el siguiente intento vuelve a arrancar y funciona.
    now += 10_001;
    (container as unknown as { options: FakeOptions }).options.diesOnStart = false;
    expect((await object.fetch(req())).status).toBe(200);
    expect(container.started).toHaveLength(2);
  });

  it("nunca inicia el contenedor sin DATABASE_URL o JWT_SECRET", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const missing of ["DATABASE_URL", "JWT_SECRET"]) {
      const container = new FakeContainer();
      const env: Record<string, unknown> = { ...vars, ...secrets };
      delete env[missing];
      const response = await makeObject(container, env).fetch(req());
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: UNAVAILABLE });
      expect(container.started).toHaveLength(0);
    }
  });

  it("si falla el reenvío responde 502 y no reintenta la petición", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let calls = 0;
    const container = new FakeContainer({
      handler: async () => { calls++; throw new Error("connection reset fixture-pass"); },
    });
    const object = makeObject(container);
    const response = await object.fetch(req("/purchases", { method: "POST", body: "{\"amount\":100}", headers: { "cf-connecting-ip": "203.0.113.7" } }));
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: UNAVAILABLE });
    expect(calls).toBe(1);
    expect(container.started).toHaveLength(1);
  });

  it("reemplaza un contenedor vivo con otra imagen tras un despliegue", async () => {
    const container = new FakeContainer({ running: true, currentImage: "registry.example.invalid/loyvanta-api:v1" });
    const object = makeObject(container);
    expect((await object.fetch(req())).status).toBe(200);
    expect(container.signals).toEqual([15]);
    expect(container.started.map((s) => s.image)).toEqual([IMAGE]);
  });

  it("no reemplaza un contenedor vivo con la misma imagen y el mismo entorno", async () => {
    const storage = new FakeStorage();
    // Primer Durable Object: arranca el contenedor y guarda la huella del entorno.
    const container = new FakeContainer();
    expect((await makeObject(container, undefined, storage).fetch(req())).status).toBe(200);
    expect(container.started).toHaveLength(1);
    // Un Durable Object nuevo (reinicio) con el mismo entorno conserva el contenedor vivo.
    expect((await makeObject(container, undefined, storage).fetch(req())).status).toBe(200);
    expect(container.signals).toEqual([]);
    expect(container.started).toHaveLength(1);
    const stored = [...storage.data.values()].join(" ");
    expect(stored).not.toContain("fixture");
  });

  it("reemplaza el contenedor vivo cuando cambia un secreto", async () => {
    const storage = new FakeStorage();
    const container = new FakeContainer();
    expect((await makeObject(container, undefined, storage).fetch(req())).status).toBe(200);
    const rotated = { ...vars, ...secrets, JWT_SECRET: "fixture-jwt-secret-rotated-0123456789abcdef" };
    expect((await makeObject(container, rotated, storage).fetch(req())).status).toBe(200);
    expect(container.signals).toEqual([15]);
    expect(container.started).toHaveLength(2);
    expect(container.started[1].env.JWT_SECRET).toBe(rotated.JWT_SECRET);
  });

  it("reemplaza un contenedor vivo sin huella guardada (entorno desconocido)", async () => {
    const container = new FakeContainer({ running: true, currentImage: IMAGE });
    expect((await makeObject(container).fetch(req())).status).toBe(200);
    expect(container.signals).toEqual([15]);
    expect(container.started).toHaveLength(1);
  });

  it("sin contenedor responde 503", async () => {
    const response = await makeObject(undefined).fetch(req());
    expect(response.status).toBe(503);
  });
});

describe("Worker", () => {
  function envWith(overrides: Record<string, unknown> = {}) {
    const stub = { fetch: vi.fn(async () => new Response("ok")) };
    const getByName = vi.fn(() => stub);
    const env = { API: { getByName }, ...vars, ...secrets, ...overrides } as unknown as Env;
    return { env, stub, getByName };
  }
  const call = (request: Request, env: Env) =>
    (worker.fetch as unknown as (r: Request, e: Env) => Promise<Response>)(request, env);

  it("sin CF-Connecting-IP responde 400 genérico y no llega al contenedor", async () => {
    const { env, stub } = envWith();
    const cases: Record<string, string>[] = [{}, { "cf-connecting-ip": "no-es-ip" }, { "x-forwarded-for": "203.0.113.7" }];
    for (const headers of cases) {
      const response = await call(new Request("https://api.loyvanta.com.mx/auth/login", { headers }), env);
      expect(response.status).toBe(400);
      expect(response.headers.get("content-type")).toContain("application/json");
      expect(await response.json()).toEqual({ error: "Solicitud no válida." });
    }
    expect(stub.fetch).not.toHaveBeenCalled();
  });

  it("con secretos requeridos ausentes o inválidos responde 503 genérico sin nombres ni valores", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const overrides of [
      { DATABASE_URL: undefined },
      { JWT_SECRET: "" },
      { DATABASE_URL: `${secrets.DATABASE_URL}&connection_limit=5` },
      { DATABASE_URL: `${secrets.DATABASE_URL}\n` },
    ]) {
      const { env, stub } = envWith(overrides);
      const response = await call(req(), env);
      expect(response.status).toBe(503);
      const text = await response.text();
      expect(JSON.parse(text)).toEqual({ error: UNAVAILABLE });
      expect(text).not.toMatch(/DATABASE_URL|JWT_SECRET|fixture|configuraci/);
      expect(stub.fetch).not.toHaveBeenCalled();
    }
    for (const c of errors.mock.calls) expect(c.join(" ")).not.toContain("fixture");
    // El nombre de la variable queda solo en el registro del Worker.
    expect(errors.mock.calls.map((c) => c.join(" ")).join("\n")).toContain("DATABASE_URL");
  });

  it("enruta por IP a una instancia estable", async () => {
    const { env, stub, getByName } = envWith();
    expect((await call(req(), env)).status).toBe(200);
    expect((await call(req(), env)).status).toBe(200);
    expect(stub.fetch).toHaveBeenCalledTimes(2);
    const names = getByName.mock.calls.map((c) => (c as unknown as [string])[0]);
    expect(names[0]).toMatch(/^api-[01]$/);
    expect(names[1]).toBe(names[0]);
  });
});
