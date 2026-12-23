import { spawn } from "node:child_process";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { installGracefulShutdown } from "../src/lib/shutdown";

function listen(handler: http.RequestListener) {
  const server = http.createServer(handler);
  return new Promise<{ server: http.Server; port: number }>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: (server.address() as AddressInfo).port }));
  });
}

function get(port: number) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: "/", agent: false }, (res) => {
      let body = "";
      res.on("data", (c) => { body += c; });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    }).on("error", reject);
  });
}

describe("installGracefulShutdown", () => {
  it("deja de aceptar conexiones, termina las peticiones en curso, desconecta Prisma y sale con 0", async () => {
    let release!: () => void;
    const slow = new Promise<void>((r) => { release = r; });
    const { server, port } = await listen(async (_req, res) => { await slow; res.end("listo"); });
    const order: string[] = [];
    const disconnect = vi.fn(async () => { order.push("disconnect"); });
    const exit = vi.fn((code: number) => { order.push(`exit:${code}`); });
    const shutdown = installGracefulShutdown(server, { disconnect, exit, timeoutMs: 5000, signals: [], log: () => {} });

    const inFlight = get(port);
    await new Promise((r) => setTimeout(r, 50));
    const done = shutdown("SIGTERM");
    await new Promise((r) => setTimeout(r, 20));
    await expect(get(port)).rejects.toThrow();
    expect(disconnect).not.toHaveBeenCalled();

    release();
    expect(await inFlight).toEqual({ status: 200, body: "listo" });
    await done;
    expect(order).toEqual(["disconnect", "exit:0"]);
    // Una segunda señal no repite el cierre.
    await shutdown("SIGINT");
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it("fuerza la salida con 1 si las conexiones no terminan a tiempo", async () => {
    const { server, port } = await listen(() => { /* nunca responde */ });
    const exit = vi.fn();
    const disconnect = vi.fn(async () => {});
    const shutdown = installGracefulShutdown(server, { disconnect, exit, timeoutMs: 150, signals: [], log: () => {} });
    get(port).catch(() => {});
    await new Promise((r) => setTimeout(r, 50));
    void shutdown("SIGTERM");
    await new Promise((r) => setTimeout(r, 300));
    expect(exit).toHaveBeenCalledWith(1);
    server.closeAllConnections();
  });

  it("sale con 1 si falla la desconexión de Prisma", async () => {
    const { server } = await listen((_req, res) => res.end());
    const exit = vi.fn();
    const shutdown = installGracefulShutdown(server, {
      disconnect: async () => { throw new Error("fallo"); }, exit, timeoutMs: 1000, signals: [], log: () => {},
    });
    await shutdown("SIGTERM");
    expect(exit).toHaveBeenCalledWith(1);
  });
});

describe("src/index.ts", () => {
  it("al recibir SIGTERM cierra y termina con código 0 en menos de 8 s", async () => {
    const root = path.join(__dirname, "..");
    const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
      cwd: root,
      env: { ...process.env, NODE_ENV: "test", PORT: "0", IMAGE_STORAGE: "local" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (c) => { output += c; });
    child.stderr.on("data", (c) => { output += c; });
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no arrancó: ${output}`)), 20000);
        child.stdout.on("data", () => { if (output.includes("listening")) { clearTimeout(timer); resolve(); } });
        child.on("exit", () => { clearTimeout(timer); reject(new Error(`terminó antes de tiempo: ${output}`)); });
      });
      const started = Date.now();
      child.kill("SIGTERM");
      const code = await new Promise<number | null>((resolve) => child.on("exit", (c) => resolve(c)));
      expect(code).toBe(0);
      expect(Date.now() - started).toBeLessThan(8000);
    } finally {
      // Si una aserción o la espera fallan, no dejar un proceso huérfano escuchando.
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
  }, 30000);
});
