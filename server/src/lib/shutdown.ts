import type { Server } from "node:http";

interface ShutdownOptions {
  /** Cierra recursos externos (Prisma) después de que el servidor deja de aceptar conexiones. */
  disconnect: () => Promise<void>;
  exit?: (code: number) => void;
  /** Tiempo máximo antes de forzar la salida; Cloud Run y Cloudflare esperan 10 s tras SIGTERM antes de SIGKILL. */
  timeoutMs?: number;
  signals?: NodeJS.Signals[];
  log?: (message: string) => void;
}

/**
 * Cierre ordenado ante SIGTERM/SIGINT: deja de aceptar conexiones, espera las peticiones en
 * curso, desconecta Prisma y sale. Si algo se atora, sale con 1 al vencer el plazo.
 * Devuelve la función de cierre (idempotente) para poder probarla.
 */
export function installGracefulShutdown(server: Server, options: ShutdownOptions) {
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const timeoutMs = options.timeoutMs ?? 8000;
  const log = options.log ?? ((message: string) => console.log(message));
  let closing: Promise<void> | undefined;

  const shutdown = (signal: string): Promise<void> => {
    closing ??= (async () => {
      log(`Señal ${signal} recibida: cerrando la API`);
      const force = setTimeout(() => {
        log("El cierre tardó demasiado: salida forzada");
        exit(1);
      }, timeoutMs);
      force.unref();
      try {
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
          // Las conexiones keep-alive inactivas no deben retrasar el cierre.
          server.closeIdleConnections();
        });
        await options.disconnect();
        clearTimeout(force);
        exit(0);
      } catch {
        clearTimeout(force);
        log("Error al cerrar la API");
        exit(1);
      }
    })();
    return closing;
  };

  for (const signal of options.signals ?? (["SIGTERM", "SIGINT"] as NodeJS.Signals[])) {
    process.once(signal, () => { void shutdown(signal); });
  }
  return shutdown;
}
