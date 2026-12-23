import { isIP } from "net";
import { NextFunction, Request, Response } from "express";

// Fixed-window counters in memory, one set per API instance (see infra/cloudflare-api/README.md).
// Move them to Postgres or Redis before running more instances.
const DEFAULT_MAX_KEYS = 50_000;

/**
 * Bounded map of fixed-window counters. When full it first drops expired entries from the
 * oldest end and then evicts the oldest entry, never the whole map, so a flood of new keys
 * cannot reset the counters an attacker is trying to escape.
 */
export class RateCounters {
  private entries = new Map<string, { count: number; resetAt: number }>();
  constructor(private maxKeys = DEFAULT_MAX_KEYS) {}

  get size() { return this.entries.size; }

  setMaxKeys(maxKeys: number) { this.maxKeys = maxKeys; }

  current(key: string, now: number) {
    const entry = this.entries.get(key);
    return entry && entry.resetAt > now ? entry.count : 0;
  }

  hit(key: string, windowMs: number, now: number) {
    const entry = this.entries.get(key);
    if (entry && entry.resetAt > now) {
      entry.count += 1;
      return;
    }
    // Re-insert so the map stays ordered by window start (oldest first).
    this.entries.delete(key);
    if (this.entries.size >= this.maxKeys) {
      for (const [k, v] of this.entries) {
        if (v.resetAt > now) break;
        this.entries.delete(k);
      }
      while (this.entries.size >= this.maxKeys) {
        const oldest = this.entries.keys().next().value;
        if (oldest === undefined) break;
        this.entries.delete(oldest);
      }
    }
    this.entries.set(key, { count: 1, resetAt: now + windowMs });
  }

  undo(key: string) {
    const entry = this.entries.get(key);
    if (entry && entry.count > 0) entry.count -= 1;
  }

  delete(key: string) { this.entries.delete(key); }

  clear() { this.entries.clear(); }
}

// Login and registration counters live apart from the public contact form ones, so filling
// the lead map can never evict a login counter.
const authCounters = new RateCounters();
const leadCounters = new RateCounters();

/**
 * Rate-limit key for an address: IPv4-mapped IPv6 ("::ffff:1.2.3.4") becomes plain IPv4 and
 * IPv6 is grouped by its /64 prefix, the block a single subscriber usually controls.
 */
export function ipRateKey(ip: string | undefined): string {
  if (!ip) return "unknown";
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped && isIP(mapped[1]) === 4) return mapped[1];
  if (isIP(ip) !== 6) return ip;
  const groups = expandIpv6(ip.split("%")[0].toLowerCase());
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/** Eight hex groups without leading zeros; the input must already be a valid IPv6 address. */
function expandIpv6(ip: string): string[] {
  let address = ip;
  // Embedded IPv4 tail ("64:ff9b::1.2.3.4") as two hex groups.
  const v4 = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    address = address.slice(0, v4.index) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = address.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const fill = tail === undefined ? [] : Array(8 - left.length - right.length).fill("0");
  return [...left, ...fill, ...right].map((g) => g.replace(/^0+(?=.)/, ""));
}

const TOO_MANY = "Demasiados intentos. Espera unos minutos y vuelve a intentarlo.";

function limitFromEnv(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

// Limits are read on each request so they can be tuned (and tested) through env.
function settings() {
  return {
    windowMs: limitFromEnv("AUTH_RATE_WINDOW_MS", 15 * 60 * 1000),
    failuresPerIp: limitFromEnv("LOGIN_MAX_FAILURES_PER_IP", 50),
    failuresPerEmail: limitFromEnv("LOGIN_MAX_FAILURES_PER_EMAIL", 10),
    registersPerIp: limitFromEnv("REGISTER_MAX_PER_IP", 50),
    leadsWindowMs: limitFromEnv("LEADS_RATE_WINDOW_MS", 60 * 60 * 1000),
    leadsPerIp: limitFromEnv("LEADS_MAX_PER_IP", 5),
    leadsGlobalPerHour: limitFromEnv("LEADS_MAX_GLOBAL_PER_HOUR", 200),
    leadsPerEmailPerDay: limitFromEnv("LEADS_MAX_PER_EMAIL_PER_DAY", 3),
  };
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function emailOf(req: Request) {
  const email = req.body?.email;
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}

// Blocks a login once the IP or the e-mail has too many failed attempts (the route
// answered 401). A successful login clears that e-mail's counter.
export function loginRateLimit(scope: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const { windowMs, failuresPerIp, failuresPerEmail } = settings();
    const now = Date.now();
    const ipKey = `login:${scope}:ip:${ipRateKey(req.ip)}`;
    const email = emailOf(req);
    const emailKey = email ? `login:${scope}:email:${email}` : null;
    if (authCounters.current(ipKey, now) >= failuresPerIp || (emailKey && authCounters.current(emailKey, now) >= failuresPerEmail)) {
      res.set("Retry-After", String(Math.ceil(windowMs / 1000)));
      return res.status(429).json({ error: TOO_MANY });
    }
    // Count the attempt up front so a burst of parallel requests cannot exceed the
    // limit, then give it back unless the credentials were rejected.
    authCounters.hit(ipKey, windowMs, now);
    if (emailKey) authCounters.hit(emailKey, windowMs, now);
    res.on("finish", () => {
      if (res.statusCode === 401) return;
      authCounters.undo(ipKey);
      if (emailKey) {
        if (res.statusCode === 200) authCounters.delete(emailKey);
        else authCounters.undo(emailKey);
      }
    });
    next();
  };
}

// Limits account creation per IP.
export function registerRateLimit(req: Request, res: Response, next: NextFunction) {
  const { windowMs, registersPerIp } = settings();
  const now = Date.now();
  const key = `register:ip:${ipRateKey(req.ip)}`;
  if (authCounters.current(key, now) >= registersPerIp) {
    res.set("Retry-After", String(Math.ceil(windowMs / 1000)));
    return res.status(429).json({ error: TOO_MANY });
  }
  authCounters.hit(key, windowMs, now);
  next();
}

// Limits submissions of the public contact form per IP, counting every attempt
// (valid, invalid or honeypot) so the endpoint cannot be used to flood the database.
export function leadRateLimit(req: Request, res: Response, next: NextFunction) {
  const { leadsWindowMs, leadsPerIp } = settings();
  const now = Date.now();
  const key = `lead:ip:${ipRateKey(req.ip)}`;
  if (leadCounters.current(key, now) >= leadsPerIp) {
    res.set("Retry-After", String(Math.ceil(leadsWindowMs / 1000)));
    return res.status(429).json({ error: TOO_MANY });
  }
  leadCounters.hit(key, leadsWindowMs, now);
  next();
}

/**
 * Caps the leads actually stored: per instance and hour, and per e-mail and day. Checked after
 * validation so junk requests (already capped per IP) do not use up the budget. Returns false
 * when a cap is reached; otherwise counts the submission.
 */
export function takeLeadQuota(email: string, now = Date.now()) {
  const { leadsGlobalPerHour, leadsPerEmailPerDay } = settings();
  const globalKey = "lead:global";
  const emailKey = `lead:email:${email}`;
  if (leadCounters.current(globalKey, now) >= leadsGlobalPerHour) return false;
  if (leadCounters.current(emailKey, now) >= leadsPerEmailPerDay) return false;
  leadCounters.hit(globalKey, HOUR_MS, now);
  leadCounters.hit(emailKey, DAY_MS, now);
  return true;
}

export const TOO_MANY_REQUESTS = TOO_MANY;

// Elite: per member, so one account cannot make the API hammer Mercado Pago or Stripe.
const eliteCounters = new RateCounters();
export const ELITE_SYNC_INTERVAL_MS = 30 * 1000;
const ELITE_CHECKOUT_WINDOW_MS = 10 * 60 * 1000;

/** True (and counted) when GET /member/elite may read the provider now: once per 30 s per member. */
export function takeEliteSyncSlot(userId: string, now = Date.now()) {
  const key = `elite:sync:${userId}`;
  if (eliteCounters.current(key, now) >= 1) return false;
  eliteCounters.hit(key, ELITE_SYNC_INTERVAL_MS, now);
  return true;
}

/** Checkout attempts per member: 5 every 10 minutes by default (ELITE_CHECKOUT_MAX_PER_WINDOW). */
export function eliteCheckoutRateLimit(req: Request & { userId?: string }, res: Response, next: NextFunction) {
  const max = limitFromEnv("ELITE_CHECKOUT_MAX_PER_WINDOW", 5);
  const now = Date.now();
  const key = `elite:checkout:${req.userId ?? "unknown"}`;
  if (eliteCounters.current(key, now) >= max) {
    res.set("Retry-After", String(Math.ceil(ELITE_CHECKOUT_WINDOW_MS / 1000)));
    return res.status(429).json({ error: TOO_MANY, code: "RATE_LIMITED" });
  }
  eliteCounters.hit(key, ELITE_CHECKOUT_WINDOW_MS, now);
  next();
}

export function resetAuthRateLimits() {
  eliteCounters.clear();
  authCounters.clear();
  leadCounters.clear();
  authCounters.setMaxKeys(DEFAULT_MAX_KEYS);
  leadCounters.setMaxKeys(DEFAULT_MAX_KEYS);
}

/** Lowers the capacity of the counter maps so tests can fill them (tests only). */
export function setRateLimitCapacityForTests(maxKeys: number) {
  authCounters.setMaxKeys(maxKeys);
  leadCounters.setMaxKeys(maxKeys);
}
