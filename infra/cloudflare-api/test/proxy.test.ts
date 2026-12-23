import { describe, expect, it, vi } from "vitest";
import {
  ConfigError,
  OPTIONAL_KEYS,
  REQUIRED_KEYS,
  buildContainerEnv,
  clientIp,
  envFingerprint,
  containerUrl,
  forwardRequestHeaders,
  forwardResponseHeaders,
  pickInstance,
  jsonError,
  waitForHealthy,
} from "../src/proxy";

const base = {
  DATABASE_URL: "postgresql://loyvanta_api.ref:fixture@pooler.example.invalid:5432/postgres?schema=loyvanta&sslmode=require",
  JWT_SECRET: "fixture-jwt-secret-for-tests-only-0123456789",
  CLIENT_URL: "https://loyvanta.zeqhora.com",
  IMAGE_STORAGE: "disabled",
  NODE_ENV: "production",
};

describe("buildContainerEnv", () => {
  it("pasa solo las claves permitidas y fija NODE_ENV y PORT", () => {
    const env = buildContainerEnv({
      ...base,
      STRIPE_SECRET_KEY: "sk_test_fixture",
      MERCADOPAGO_ACCESS_TOKEN: "mp_test_fixture",
      MERCADOPAGO_WEBHOOK_SECRET: "mp_webhook_fixture",
      CORS_ALLOWED_ORIGINS: "https://admin.example.invalid",
      API: { binding: true },
      UNRELATED_TOKEN: "no-debe-pasar",
      LOCAL_UPLOADS_PERSISTENT: "true",
      PORT: "9999",
    });
    expect(env).toEqual({
      ...base,
      DATABASE_URL: `${base.DATABASE_URL}&connection_limit=2&pool_timeout=10`,
      PORT: "4000",
      STRIPE_SECRET_KEY: "sk_test_fixture",
      MERCADOPAGO_ACCESS_TOKEN: "mp_test_fixture",
      MERCADOPAGO_WEBHOOK_SECRET: "mp_webhook_fixture",
      CORS_ALLOWED_ORIGINS: "https://admin.example.invalid",
    });
  });

  it("omite opcionales vacíos o que no son texto", () => {
    const env = buildContainerEnv({ ...base, ANTHROPIC_API_KEY: "", STRIPE_WEBHOOK_SECRET: "  ", ASSISTANT_RATE_LIMIT: 5 });
    expect(Object.keys(env).sort()).toEqual(["CLIENT_URL", "DATABASE_URL", "IMAGE_STORAGE", "JWT_SECRET", "NODE_ENV", "PORT"]);
  });

  it("falla con los nombres de las requeridas que faltan, sin valores", () => {
    const run = () => buildContainerEnv({ ...base, DATABASE_URL: "", JWT_SECRET: undefined });
    expect(run).toThrow("Faltan variables requeridas: DATABASE_URL, JWT_SECRET");
    try { run(); } catch (error) {
      expect(String(error)).not.toContain(base.CLIENT_URL);
    }
  });

  it("rechaza un NODE_ENV distinto de production sin mostrar otros valores", () => {
    expect(() => buildContainerEnv({ ...base, NODE_ENV: "development" })).toThrow("NODE_ENV debe ser production");
  });

  it("no registra nada en consola", () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m));
    buildContainerEnv({ ...base, ANTHROPIC_API_KEY: "fixture" });
    try { buildContainerEnv({}); } catch { /* esperado */ }
    for (const spy of spies) { expect(spy).not.toHaveBeenCalled(); spy.mockRestore(); }
  });

  describe("presupuesto de conexiones de DATABASE_URL", () => {
    const url = (query: string) => `postgresql://loyvanta_api.ref:fixture-pass@pooler.example.invalid:5432/postgres${query}`;
    const dbUrl = (query: string) => buildContainerEnv({ ...base, DATABASE_URL: url(query) }).DATABASE_URL;

    it("fija connection_limit=2 y pool_timeout=10 si faltan", () => {
      const result = new URL(dbUrl("?schema=loyvanta&sslmode=require"));
      expect(result.searchParams.get("connection_limit")).toBe("2");
      expect(result.searchParams.get("pool_timeout")).toBe("10");
      expect(result.searchParams.get("schema")).toBe("loyvanta");
      expect(result.searchParams.get("sslmode")).toBe("require");
      expect(result.username).toBe("loyvanta_api.ref");
      expect(result.password).toBe("fixture-pass");
    });

    it("funciona sin consulta previa y no recodifica los parámetros existentes", () => {
      expect(dbUrl("")).toBe(url("?connection_limit=2&pool_timeout=10"));
      expect(dbUrl("?schema=loyvanta&options=-c%20x%3Dy")).toBe(url("?schema=loyvanta&options=-c%20x%3Dy&connection_limit=2&pool_timeout=10"));
    });

    it("respeta connection_limit 1 o 2 y un pool_timeout propio", () => {
      expect(dbUrl("?schema=loyvanta&connection_limit=1&pool_timeout=20")).toBe(url("?schema=loyvanta&connection_limit=1&pool_timeout=20"));
      expect(dbUrl("?connection_limit=2")).toBe(url("?connection_limit=2&pool_timeout=10"));
    });

    it.each(["3", "5", "0", "-1", "1.5", "dos", "", "2abc"])("rechaza connection_limit=%s sin mostrar la URL", (value) => {
      const run = () => buildContainerEnv({ ...base, DATABASE_URL: url(`?schema=loyvanta&connection_limit=${value}`) });
      expect(run).toThrow(ConfigError);
      try { run(); } catch (error) {
        expect(String(error)).toContain("DATABASE_URL");
        expect(String(error)).not.toContain("fixture-pass");
        expect(String(error)).not.toContain("pooler.example.invalid");
      }
    });

    it("rechaza connection_limit repetido, pool_timeout inválido y URL no válida", () => {
      for (const value of [
        url("?connection_limit=1&connection_limit=5"),
        url("?pool_timeout=abc"),
        url("?pool_timeout=0"),
        "no es una url fixture-pass",
        "https://pooler.example.invalid/postgres",
        url("?schema=loyvanta#frag"),
      ]) {
        const run = () => buildContainerEnv({ ...base, DATABASE_URL: value });
        expect(run).toThrow(ConfigError);
        try { run(); } catch (error) { expect(String(error)).not.toContain("fixture-pass"); }
      }
    });
    it.each([
      ["salto de línea final", "\n"],
      ["retorno de carro final", "\r\n"],
      ["espacio final", " "],
      ["tabulador final", "\t"],
    ])("rechaza DATABASE_URL con %s sin mostrar la URL", (_name, suffix) => {
      for (const value of [`${url("?schema=loyvanta")}${suffix}`, `${suffix}${url("?schema=loyvanta")}`]) {
        const run = () => buildContainerEnv({ ...base, DATABASE_URL: value });
        expect(run).toThrow(ConfigError);
        try { run(); } catch (error) {
          expect(String(error)).toContain("DATABASE_URL");
          expect(String(error)).not.toContain("fixture-pass");
        }
      }
    });

    it("rechaza DATABASE_URL con espacios o caracteres de control internos", () => {
      for (const value of [
        url("?schema=loyvanta&sslmode=require\n"),
        url("?schema=loy\tvanta"),
        url("?schema=loyvanta &sslmode=require"),
        url("?schema=loyvanta\u0000"),
        url("?schema=loyvanta\u007f"),
      ]) {
        expect(() => buildContainerEnv({ ...base, DATABASE_URL: value })).toThrow(ConfigError);
      }
    });
  });

  it("pasa TOTP_ENCRYPTION_KEY al contenedor cuando está definida", () => {
    const key = "fixture-totp-key-for-tests-only-0123456789";
    expect(buildContainerEnv({ ...base, TOTP_ENCRYPTION_KEY: key }).TOTP_ENCRYPTION_KEY).toBe(key);
    expect(buildContainerEnv(base).TOTP_ENCRYPTION_KEY).toBeUndefined();
  });

  it("la lista permitida no repite claves ni incluye las fijas o peligrosas", () => {
    const all = [...REQUIRED_KEYS, ...OPTIONAL_KEYS] as string[];
    expect(new Set(all).size).toBe(all.length);
    for (const key of ["PORT", "NODE_ENV", "LOCAL_UPLOADS_PERSISTENT"]) expect(all).not.toContain(key);
  });
});

describe("forwardRequestHeaders", () => {
  it("reemplaza X-Forwarded-For con CF-Connecting-IP y fija el protocolo", () => {
    const headers = forwardRequestHeaders(new Headers({
      "cf-connecting-ip": "203.0.113.7",
      "x-forwarded-for": "198.51.100.1, 10.0.0.1",
      "x-real-ip": "198.51.100.1",
      forwarded: "for=198.51.100.1",
      "x-forwarded-proto": "http",
      host: "api.loyvanta.com.mx",
      "cf-ray": "abc",
      authorization: "Bearer fixture",
      "content-type": "application/json",
    }), "https:");
    expect(headers.get("x-forwarded-for")).toBe("203.0.113.7");
    expect(headers.get("x-forwarded-proto")).toBe("https");
    expect(headers.get("x-real-ip")).toBeNull();
    expect(headers.get("forwarded")).toBeNull();
    expect(headers.get("host")).toBeNull();
    expect(headers.get("cf-ray")).toBeNull();
    expect(headers.get("cf-connecting-ip")).toBeNull();
    expect(headers.get("authorization")).toBe("Bearer fixture");
    expect(headers.get("content-type")).toBe("application/json");
  });

  it("no deja pasar un X-Forwarded-For del cliente si falta CF-Connecting-IP", () => {
    const headers = forwardRequestHeaders(new Headers({ "x-forwarded-for": "198.51.100.1" }), "https:");
    expect(headers.get("x-forwarded-for")).toBeNull();
  });

  it("quita encabezados hop-by-hop, incluidos los nombrados en Connection", () => {
    const headers = forwardRequestHeaders(new Headers({
      connection: "keep-alive, x-custom-hop",
      "keep-alive": "timeout=5",
      "x-custom-hop": "1",
      upgrade: "websocket",
      te: "trailers",
      "proxy-authorization": "Basic fixture",
      "stripe-signature": "t=1,v1=fixture",
    }), "https:");
    for (const name of ["connection", "keep-alive", "x-custom-hop", "upgrade", "te", "proxy-authorization"]) {
      expect(headers.get(name)).toBeNull();
    }
    expect(headers.get("stripe-signature")).toBe("t=1,v1=fixture");
  });
});

describe("forwardResponseHeaders", () => {
  it("conserva los encabezados de la API y quita los hop-by-hop", () => {
    const headers = forwardResponseHeaders(new Headers({
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "keep-alive": "timeout=5",
      "set-cookie": "a=b",
    }));
    expect(headers.get("content-type")).toBe("text/event-stream");
    expect(headers.get("cache-control")).toBe("no-cache");
    expect(headers.get("set-cookie")).toBe("a=b");
    expect(headers.get("connection")).toBeNull();
    expect(headers.get("keep-alive")).toBeNull();
  });
});

describe("clientIp", () => {
  it("acepta IPv4 e IPv6 y rechaza valores extraños", () => {
    expect(clientIp(new Headers({ "cf-connecting-ip": "2001:db8::1" }))).toBe("2001:db8::1");
    expect(clientIp(new Headers({ "cf-connecting-ip": "1.2.3.4, 5.6.7.8" }))).toBeNull();
    expect(clientIp(new Headers({ "cf-connecting-ip": "<script>" }))).toBeNull();
    expect(clientIp(new Headers())).toBeNull();
  });
});

describe("pickInstance", () => {
  it("es estable por IP y queda dentro del grupo", () => {
    for (const ip of ["203.0.113.7", "2001:db8::1", "198.51.100.200"]) {
      const first = pickInstance(ip, 2);
      expect(first).toBeGreaterThanOrEqual(0);
      expect(first).toBeLessThan(2);
      expect(pickInstance(ip, 2)).toBe(first);
    }
  });

  it("reparte IPs distintas entre las instancias", () => {
    const counts = [0, 0];
    for (let i = 0; i < 1000; i++) counts[pickInstance(`198.51.${i >> 8}.${i & 255}`, 2)]++;
    expect(Math.min(...counts)).toBeGreaterThan(350);
  });

  it("sin IP elige al azar dentro del grupo", () => {
    expect(pickInstance(null, 2, () => 0.99)).toBe(1);
    expect(pickInstance(null, 2, () => 0)).toBe(0);
    expect(pickInstance("203.0.113.7", 1)).toBe(0);
  });
});

describe("containerUrl", () => {
  it("conserva ruta y consulta y fija el origen del contenedor", () => {
    expect(containerUrl("https://api.loyvanta.com.mx/stores?plaza=1&q=caf%C3%A9").href)
      .toBe("http://container/stores?plaza=1&q=caf%C3%A9");
  });

  it("una ruta que empieza con // no cambia el destino", () => {
    const url = containerUrl("https://api.loyvanta.com.mx//evil.example/x?y=1");
    expect(url.host).toBe("container");
    expect(url.pathname).toBe("//evil.example/x");
  });
});

describe("jsonError", () => {
  it("devuelve JSON sin detalles internos", async () => {
    const response = jsonError(503, "No disponible");
    expect(response.status).toBe(503);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toEqual({ error: "No disponible" });
  });
});

describe("waitForHealthy", () => {
  function clock() {
    let t = 0;
    return { now: () => t, sleep: async (ms: number) => { t += ms; } };
  }

  it("reintenta hasta que /health responde ok", async () => {
    const c = clock();
    let calls = 0;
    const probe = async () => {
      calls++;
      if (calls < 3) throw new Error("connection refused");
      return { ok: calls >= 4 };
    };
    expect(await waitForHealthy({ probe, isRunning: () => true, deadlineMs: 10_000, intervalMs: 500, ...c })).toBe(true);
    expect(calls).toBe(4);
  });

  it("se rinde al vencer el plazo", async () => {
    const c = clock();
    const probe = vi.fn(async () => ({ ok: false }));
    expect(await waitForHealthy({ probe, isRunning: () => true, deadlineMs: 2_000, intervalMs: 500, ...c })).toBe(false);
    expect(probe).toHaveBeenCalledTimes(4);
  });

  it("deja de esperar si el contenedor se detuvo", async () => {
    const c = clock();
    const probe = vi.fn(async () => ({ ok: false }));
    let running = true;
    probe.mockImplementationOnce(async () => { running = false; return { ok: false }; });
    expect(await waitForHealthy({ probe, isRunning: () => running, deadlineMs: 60_000, intervalMs: 500, ...c })).toBe(false);
    expect(probe).toHaveBeenCalledTimes(1);
  });
});

describe("envFingerprint", () => {
  it("es estable ante el orden de las claves y cambia si cambia un valor", async () => {
    const a = await envFingerprint({ A: "1", B: "2" });
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await envFingerprint({ B: "2", A: "1" })).toBe(a);
    expect(await envFingerprint({ A: "1", B: "3" })).not.toBe(a);
    expect(await envFingerprint({ A: "1", B: "2", C: "" })).not.toBe(a);
  });
});
