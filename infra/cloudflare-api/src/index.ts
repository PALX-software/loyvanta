import { DurableObject } from "cloudflare:workers";
import {
  CONTAINER_PORT,
  ConfigError,
  buildContainerEnv,
  clientIp,
  containerUrl,
  envFingerprint,
  forwardRequestHeaders,
  forwardResponseHeaders,
  jsonError,
  pickInstance,
  waitForHealthy,
} from "./proxy";

export interface Env {
  API: DurableObjectNamespace<ApiContainer>;
  DATABASE_URL: string;
  JWT_SECRET: string;
  CLIENT_URL: string;
  IMAGE_STORAGE: string;
  NODE_ENV: string;
  [key: string]: unknown;
}

/** Instancias con nombre fijo; ver README para el efecto en los límites en memoria. */
const POOL_SIZE = 2;
const INACTIVITY_TIMEOUT_MS = 15 * 60 * 1000;
const HEALTH_DEADLINE_MS = 60_000;
const HEALTH_INTERVAL_MS = 500;
const HEALTH_PROBE_TIMEOUT_MS = 3_000;
const DRAIN_TIMEOUT_MS = 10_000;
/** Tras un arranque fallido, las peticiones responden 503 sin reintentar durante este tiempo. */
const FAILURE_COOLDOWN_MS = 10_000;
const SIGTERM = 15;
/** Clave en el almacenamiento del Durable Object con la huella del entorno del contenedor vivo. */
const ENV_FINGERPRINT_KEY = "containerEnvFingerprint";

const UNAVAILABLE = "La API no está disponible en este momento. Intenta de nuevo en unos minutos.";
const BAD_REQUEST = "Solicitud no válida.";

export class ApiContainer extends DurableObject<Env> {
  private starting: Promise<void> | undefined;
  private ready = false;
  private imageChecked = false;
  private failedUntil = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const container = ctx.container;
    if (container?.running) {
      void ctx.blockConcurrencyWhile(() => container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS));
    }
  }

  async fetch(request: Request): Promise<Response> {
    const container = this.ctx.container;
    if (!container) return jsonError(503, UNAVAILABLE);

    if (!this.ready || !container.running) {
      this.ready = false;
      if (!this.starting && Date.now() < this.failedUntil) return jsonError(503, UNAVAILABLE);
      this.starting ??= this.startAndWait(container).finally(() => {
        this.starting = undefined;
      });
      try {
        await this.starting;
      } catch (error) {
        this.failedUntil = Date.now() + FAILURE_COOLDOWN_MS;
        console.error("No se pudo iniciar el contenedor de la API:", errorName(error));
        return jsonError(503, UNAVAILABLE);
      }
    }

    const incoming = new URL(request.url);
    const target = containerUrl(request.url);
    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    const forwarded = new Request(target, {
      method: request.method,
      headers: forwardRequestHeaders(request.headers, incoming.protocol),
      body: hasBody ? request.body : null,
      redirect: "manual",
    });

    let response: Response;
    try {
      response = await container.getTcpPort(CONTAINER_PORT).fetch(forwarded);
    } catch (error) {
      this.ready = false;
      console.error("Fallo al reenviar a la API:", errorName(error));
      return jsonError(502, UNAVAILABLE);
    }
    // El cuerpo se transmite tal cual (streaming), sin almacenarlo en memoria.
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: forwardResponseHeaders(response.headers),
    });
  }

  private async startAndWait(container: Container): Promise<void> {
    const image = container.images.api;
    if (!image) throw new StartupError("La imagen api no está configurada");

    const env = buildContainerEnv(this.env);
    const fingerprint = await envFingerprint(env);

    // Tras un despliegue con imagen nueva, o tras cambiar un secreto o variable (Cloudflare
    // crea una versión nueva y reinicia el Durable Object), el contenedor anterior sigue vivo
    // con el entorno con el que arrancó: se reemplaza. Se comprueba una vez por vida del
    // Durable Object.
    if (!this.imageChecked && container.running) {
      const info = await container.inspect();
      const imageChanged = Boolean(info && info.image !== "" && info.image !== image);
      const stored = await this.ctx.storage.get<string>(ENV_FINGERPRINT_KEY);
      if (imageChanged || stored !== fingerprint) await this.stop(container);
    }
    this.imageChecked = true;

    if (!container.running) {
      container.start({ image, instance: "basic", enableInternet: true, env });
      await this.ctx.storage.put(ENV_FINGERPRINT_KEY, fingerprint);
      container.monitor().then(
        () => { this.ready = false; },
        (error: unknown) => {
          this.ready = false;
          console.error("El contenedor de la API se detuvo con error:", errorName(error));
        },
      );
    }
    await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);

    const port = container.getTcpPort(CONTAINER_PORT);
    const healthy = await waitForHealthy({
      probe: async () => {
        const response = await port.fetch("http://container/health", { signal: AbortSignal.timeout(HEALTH_PROBE_TIMEOUT_MS) });
        await response.body?.cancel();
        return response;
      },
      isRunning: () => container.running,
      deadlineMs: HEALTH_DEADLINE_MS,
      intervalMs: HEALTH_INTERVAL_MS,
    });
    if (!healthy) throw new StartupError("La API no respondió en /health a tiempo o se detuvo");
    this.ready = true;
  }

  private async stop(container: Container): Promise<void> {
    container.signal(SIGTERM);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        container.monitor().catch(() => undefined),
        new Promise<void>((resolve) => { timer = setTimeout(resolve, DRAIN_TIMEOUT_MS); }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
    if (container.running) await container.destroy();
  }
}

/** Error propio con un mensaje fijo, seguro de registrar. */
class StartupError extends Error {
  override name = "StartupError";
}

/** Para errores ajenos solo se registra el nombre: su mensaje podría incluir datos. */
function errorName(error: unknown): string {
  if (error instanceof ConfigError || error instanceof StartupError) return error.message;
  return error instanceof Error ? error.name : "Error";
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Cloudflare fija CF-Connecting-IP en todo el tráfico de Internet. Sin ella no se puede
    // aplicar un límite por IP, así que se rechaza en vez de compartir un solo contador.
    const ip = clientIp(request.headers);
    if (!ip) return jsonError(400, BAD_REQUEST);

    // Sin `secrets.required` en wrangler.jsonc el primer despliegue funciona antes de cargar
    // los secretos; mientras falten (o la configuración sea inválida) se responde 503 y el
    // contenedor nunca arranca. La respuesta pública es genérica; el registro nombra
    // variables, nunca valores.
    try {
      buildContainerEnv(env);
    } catch (error) {
      console.error("Configuración incompleta del Worker:", errorName(error));
      return jsonError(503, UNAVAILABLE);
    }

    const stub = env.API.getByName(`api-${pickInstance(ip, POOL_SIZE)}`);
    try {
      return await stub.fetch(request);
    } catch (error) {
      console.error("Fallo al contactar el Durable Object de la API:", errorName(error));
      return jsonError(503, UNAVAILABLE);
    }
  },
} satisfies ExportedHandler<Env>;
