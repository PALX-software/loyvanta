import { isIP } from "net";
import { NextFunction, Request, Response } from "express";

// Fixed-window counters in memory, one set per API instance (see infra/cloudflare-api/README.md).
// Move them to Postgres or Redis before running more instances.
const DEFAULT_MAX_KEYS = 50_000;

type Entry = { count: number; resetAt: number; limit: number };

/**
 * Bounded map of fixed-window counters. When full it never clears the whole map, so a flood
 * of new keys cannot reset the counters an attacker is trying to escape:
 * 1. it drops every expired entry (the whole map is scanned: windows of different lengths
 *    expire out of insertion order);
 * 2. if still full, it evicts the oldest entries that are below their limit (a small batch,
 *    so a flood does not rescan the map on every request);
 * 3. only if every entry is at its limit, the oldest one.
 * A key that reached its limit (a blocked IP or e-mail) is therefore the last to go.
 */
export class RateCounters {
  private entries = new Map<string, Entry>();
  constructor(private maxKeys = DEFAULT_MAX_KEYS) {}

  get size() { return this.entries.size; }

  setMaxKeys(maxKeys: number) { this.maxKeys = maxKeys; }

  current(key: string, now: number) {
    const entry = this.entries.get(key);
    return entry && entry.resetAt > now ? entry.count : 0;
  }

  // limit: the count at which the caller blocks this key; used to choose what to evict.
  hit(key: string, windowMs: number, now: number, limit = Number.POSITIVE_INFINITY) {
    const entry = this.entries.get(key);
    if (entry && entry.resetAt > now) {
      entry.count += 1;
      entry.limit = limit;
      return;
    }
    // Re-insert so the map stays ordered by window start (oldest first).
    this.entries.delete(key);
    if (this.entries.size >= this.maxKeys) this.makeRoom(now);
    this.entries.set(key, { count: 1, resetAt: now + windowMs, limit });
  }

  private makeRoom(now: number) {
    for (const [k, v] of this.entries) {
      if (v.resetAt <= now) this.entries.delete(k);
    }
    if (this.entries.size < this.maxKeys) return;
    let batch = Math.max(1, Math.floor(this.maxKeys / 100));
    for (const [k, v] of this.entries) {
      if (batch === 0) break;
      if (v.count < v.limit) {
        this.entries.delete(k);
        batch -= 1;
      }
    }
    while (this.entries.size >= this.maxKeys) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  undo(key: string) {
    const entry = this.entries.get(key);
    if (!entry) return;
    entry.count -= 1;
    // An undone hit must not take up space: a flood of them would evict real counters.
    if (entry.count <= 0) this.entries.delete(key);
  }

  delete(key: string) { this.entries.delete(key); }

  clear() { this.entries.clear(); }
}

// Separate maps so one kind of flood cannot evict another kind of counter:
// - authCounters: login failures and registrations per IP;
// - loginPairCounters: login failures per e-mail and address;
// - emailCounters: login failures and stored leads per e-mail. Only well-formed requests
//   add to it (a valid e-mail; for leads, a submission that passed validation);
// - leadIpCounters: contact form submissions per IP (/64 and /48 for IPv6).
// The global lead counter is a plain variable: it cannot be evicted at all.
const authCounters = new RateCounters();
const loginPairCounters = new RateCounters();
const emailCounters = new RateCounters();
const leadIpCounters = new RateCounters();
let leadGlobal = { count: 0, resetAt: 0 };

/**
 * The plain IPv4 address behind an IPv4-mapped IPv6 address, in any spelling
 * ("::ffff:1.2.3.4", "::ffff:0102:0304", "0:0:0:0:0:ffff:102:304"), or null.
 */
export function mappedIpv4(ip: string | undefined): string | null {
  if (!ip || isIP(ip) !== 6) return null;
  const groups = expandIpv6(ip.split("%")[0].toLowerCase());
  if (groups.length !== 8 || groups.slice(0, 5).some((g) => g !== "0") || groups[5] !== "ffff") return null;
  const [hi, lo] = [parseInt(groups[6], 16), parseInt(groups[7], 16)];
  return [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff].join(".");
}

/**
 * Rate-limit key for an address: IPv4-mapped IPv6 (dotted or hex) becomes plain IPv4 and
 * IPv6 is grouped by its /64 prefix, the block a single subscriber usually controls.
 */
export function ipRateKey(ip: string | undefined): string {
  if (!ip) return "unknown";
  const v4 = mappedIpv4(ip);
  if (v4) return v4;
  if (isIP(ip) !== 6) return ip;
  const groups = expandIpv6(ip.split("%")[0].toLowerCase());
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/** The /48 block of an IPv6 address (a typical site allocation), or null for IPv4. */
export function ipv6Block48(ip: string | undefined): string | null {
  if (!ip || mappedIpv4(ip) || isIP(ip) !== 6) return null;
  const groups = expandIpv6(ip.split("%")[0].toLowerCase());
  return `${groups.slice(0, 3).join(":")}::/48`;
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
    leadsPerIpv6Block48: limitFromEnv("LEADS_MAX_PER_IPV6_48", 20),
    leadsGlobalPerHour: limitFromEnv("LEADS_MAX_GLOBAL_PER_HOUR", 200),
    leadsPerEmailPerDay: limitFromEnv("LEADS_MAX_PER_EMAIL_PER_DAY", 3),
  };
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// Only a plausible e-mail gets a per-e-mail counter, so junk cannot fill that map.
const PLAUSIBLE_EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{1,63}$/;
function emailOf(req: Request) {
  const email = req.body?.email;
  const normalized = typeof email === "string" ? email.trim().toLowerCase() : "";
  return normalized.length <= 254 && PLAUSIBLE_EMAIL.test(normalized) ? normalized : "";
}

// Plaza slug sent by a member login: part of the per-account key, since the same e-mail may
// have one account per plaza. Normalized like slugSchema (trimmed), so " plaza-a " and
// "plaza-a" share one counter; only a well-formed slug is used.
const PLAUSIBLE_SLUG = /^[a-z0-9-]{1,48}$/;
export function plazaSlugOf(req: Request) {
  const slug = req.body?.plazaSlug;
  const normalized = typeof slug === "string" ? slug.trim() : "";
  return PLAUSIBLE_SLUG.test(normalized) ? normalized : "";
}

export interface LoginLimitOptions {
  /** Extra part of the per-account key (member logins: the plaza slug). */
  accountPrefix?: (req: Request) => string;
  /** Stricter limits (superadmin). Env values still win when set. */
  failuresPerIp?: number;
  failuresPerEmail?: number;
}

// One account from any address: well above the limit from a single address, so a stranger who
// only knows the e-mail cannot lock its owner out from one place, but a distributed guess stops.
const ACCOUNT_WIDE_FACTOR = 5;

// Blocks a login once the IP, the account (e-mail, and plaza for members) from that IP, or the
// account from any IP has too many failed attempts (the route answered 401). A successful login
// clears the account's counters.
export function loginRateLimit(scope: string, options: LoginLimitOptions = {}) {
  return (req: Request, res: Response, next: NextFunction) => {
    const limits = settings();
    const { windowMs } = limits;
    const failuresPerIp = options.failuresPerIp ? limitFromEnv(`LOGIN_MAX_FAILURES_PER_IP_${scope.toUpperCase()}`, options.failuresPerIp) : limits.failuresPerIp;
    const failuresPerEmail = options.failuresPerEmail
      ? limitFromEnv(`LOGIN_MAX_FAILURES_PER_EMAIL_${scope.toUpperCase()}`, options.failuresPerEmail)
      : limits.failuresPerEmail;
    const now = Date.now();
    const ipKey = `login:${scope}:ip:${ipRateKey(req.ip)}`;
    const email = emailOf(req);
    const prefix = options.accountPrefix ? options.accountPrefix(req) : "";
    const account = `login:${scope}:email:${prefix ? `${prefix}:` : ""}${email}`;
    const accountKeys = email
      ? [
          { counters: loginPairCounters, key: `${account}:ip:${ipRateKey(req.ip)}`, limit: failuresPerEmail },
          { counters: emailCounters, key: account, limit: failuresPerEmail * ACCOUNT_WIDE_FACTOR },
        ]
      : [];
    if (authCounters.current(ipKey, now) >= failuresPerIp || accountKeys.some(({ counters, key, limit }) => counters.current(key, now) >= limit)) {
      res.set("Retry-After", String(Math.ceil(windowMs / 1000)));
      return res.status(429).json({ error: TOO_MANY });
    }
    // Count the attempt up front so a burst of parallel requests cannot exceed the
    // limit, then give it back unless the credentials were rejected.
    authCounters.hit(ipKey, windowMs, now, failuresPerIp);
    for (const { counters, key, limit } of accountKeys) counters.hit(key, windowMs, now, limit);
    res.on("finish", () => {
      // A 401 counts as a failure unless the route marked it as not one (e.g. "now enter
      // your TOTP code" after a correct password).
      if (res.statusCode === 401 && !res.locals.notALoginFailure) return;
      authCounters.undo(ipKey);
      for (const { counters, key } of accountKeys) {
        if (res.statusCode === 200) counters.delete(key);
        else counters.undo(key);
      }
    });
    next();
  };
}

const MAX_CODE_FAILURES = 5;

/**
 * Second factor of an account whose password was right: 5 wrong codes per window from any
 * address. Only whoever has the password gets here, so it cannot be used to lock out a stranger.
 * Counts the attempt up front; call `accepted` when the code was right.
 */
export function takeCodeAttempt(accountId: string, now = Date.now()) {
  const key = `login:code:${accountId}`;
  if (emailCounters.current(key, now) >= MAX_CODE_FAILURES) return null;
  emailCounters.hit(key, settings().windowMs, now, MAX_CODE_FAILURES);
  return { accepted: () => emailCounters.delete(key) };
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
  authCounters.hit(key, windowMs, now, registersPerIp);
  next();
}

// Limits submissions of the public contact form per IP (IPv6 per /64, and also per /48 so
// one site cannot rotate through its /64 blocks), counting every attempt (valid, invalid
// or honeypot) so the endpoint cannot be used to flood the database.
export function leadRateLimit(req: Request, res: Response, next: NextFunction) {
  const { leadsWindowMs, leadsPerIp, leadsPerIpv6Block48 } = settings();
  const now = Date.now();
  const key = `lead:ip:${ipRateKey(req.ip)}`;
  const block = ipv6Block48(req.ip);
  const blockKey = block ? `lead:ip48:${block}` : null;
  if (leadIpCounters.current(key, now) >= leadsPerIp || (blockKey && leadIpCounters.current(blockKey, now) >= leadsPerIpv6Block48)) {
    res.set("Retry-After", String(Math.ceil(leadsWindowMs / 1000)));
    return res.status(429).json({ error: TOO_MANY });
  }
  leadIpCounters.hit(key, leadsWindowMs, now, leadsPerIp);
  if (blockKey) leadIpCounters.hit(blockKey, leadsWindowMs, now, leadsPerIpv6Block48);
  next();
}

export type LeadQuota = "ok" | "global" | "email";

/**
 * Caps the leads actually stored: per instance and hour ("global"), and per e-mail and day
 * ("email"). Checked after validation so junk requests (already capped per IP) do not use up
 * the budget. Counts the submission only when it returns "ok".
 */
export function takeLeadQuota(email: string, now = Date.now()): LeadQuota {
  const { leadsGlobalPerHour, leadsPerEmailPerDay } = settings();
  const emailKey = `lead:email:${email}`;
  if (leadGlobal.resetAt <= now) leadGlobal = { count: 0, resetAt: now + HOUR_MS };
  if (leadGlobal.count >= leadsGlobalPerHour) return "global";
  if (emailCounters.current(emailKey, now) >= leadsPerEmailPerDay) return "email";
  leadGlobal.count += 1;
  emailCounters.hit(emailKey, DAY_MS, now, leadsPerEmailPerDay);
  return "ok";
}

/** Gives back a quota taken by takeLeadQuota when the lead could not be stored. */
export function releaseLeadQuota(email: string) {
  if (leadGlobal.count > 0) leadGlobal.count -= 1;
  emailCounters.undo(`lead:email:${email}`);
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
  eliteCounters.hit(key, ELITE_SYNC_INTERVAL_MS, now, 1);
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
  eliteCounters.hit(key, ELITE_CHECKOUT_WINDOW_MS, now, max);
  next();
}

const ELITE_MANAGE_WINDOW_MS = 10 * 60 * 1000;

/**
 * Cancel, resume and confirm (Stripe's return) per member, shared by /member/elite and
 * /subscription: 10 every 10 minutes by default (ELITE_MANAGE_MAX_PER_WINDOW). Each call
 * reaches Stripe or Mercado Pago, so a loop cannot hammer the providers.
 */
export function eliteManageRateLimit(req: Request & { userId?: string }, res: Response, next: NextFunction) {
  const max = limitFromEnv("ELITE_MANAGE_MAX_PER_WINDOW", 10);
  const now = Date.now();
  const key = `elite:manage:${req.userId ?? "unknown"}`;
  if (eliteCounters.current(key, now) >= max) {
    res.set("Retry-After", String(Math.ceil(ELITE_MANAGE_WINDOW_MS / 1000)));
    return res.status(429).json({ error: TOO_MANY, code: "RATE_LIMITED" });
  }
  eliteCounters.hit(key, ELITE_MANAGE_WINDOW_MS, now, max);
  next();
}

const closeCounters = new RateCounters();
const CLOSE_WINDOW_MS = 15 * 60 * 1000;

/** Attempts to close an account ask for the password: 5 every 15 minutes per member. */
export function accountCloseRateLimit(req: Request & { userId?: string }, res: Response, next: NextFunction) {
  const now = Date.now();
  const key = `account:close:${req.userId ?? "unknown"}`;
  if (closeCounters.current(key, now) >= 5) {
    res.set("Retry-After", String(Math.ceil(CLOSE_WINDOW_MS / 1000)));
    return res.status(429).json({ error: TOO_MANY, code: "RATE_LIMITED" });
  }
  closeCounters.hit(key, CLOSE_WINDOW_MS, now, 5);
  next();
}

const ALL_COUNTERS = [loginPairCounters, authCounters, emailCounters, leadIpCounters, eliteCounters, closeCounters];

export function resetAuthRateLimits() {
  leadGlobal = { count: 0, resetAt: 0 };
  for (const counters of ALL_COUNTERS) {
    counters.clear();
    counters.setMaxKeys(DEFAULT_MAX_KEYS);
  }
}

/** Lowers the capacity of the counter maps so tests can fill them (tests only). */
export function setRateLimitCapacityForTests(maxKeys: number) {
  for (const counters of ALL_COUNTERS) counters.setMaxKeys(maxKeys);
}
