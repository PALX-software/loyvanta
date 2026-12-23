import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { READY_CACHE_MS, resetReadyCache } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { api } from "./helpers";

describe("/ready guarda el resultado unos segundos", () => {
  beforeEach(() => {
    resetReadyCache();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-23T12:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetReadyCache();
  });

  it("consulta la base una vez por intervalo", async () => {
    const spy = vi.spyOn(prisma.user, "findFirst");
    expect((await api().get("/ready")).body).toEqual({ ok: true });
    expect((await api().get("/ready")).status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + READY_CACHE_MS + 1);
    expect((await api().get("/ready")).status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("las peticiones simultáneas comparten una sola consulta", async () => {
    const spy = vi.spyOn(prisma.user, "findFirst");
    const results = await Promise.all(Array.from({ length: 10 }, () => api().get("/ready")));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("un fallo también se guarda y se vuelve a comprobar al vencer", async () => {
    const spy = vi.spyOn(prisma.user, "findFirst").mockRejectedValueOnce(new Error("sin conexión"));
    const failed = await api().get("/ready");
    expect(failed.status).toBe(503);
    expect(failed.body).toEqual({ ok: false, code: "DATABASE_UNAVAILABLE" });
    expect((await api().get("/ready")).status).toBe(503);
    expect(spy).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + READY_CACHE_MS + 1);
    expect((await api().get("/ready")).status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
