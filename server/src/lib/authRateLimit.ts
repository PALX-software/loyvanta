import { NextFunction, Request, Response } from "express";

// Fixed-window counters in memory, enough for the single API instance. Move them to
// Postgres or Redis when the API runs on more than one machine.
const counters = new Map<string, { count: number; resetAt: number }>();
const MAX_KEYS = 50_000;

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
  };
}

function current(key: string, now: number) {
  const entry = counters.get(key);
  return entry && entry.resetAt > now ? entry.count : 0;
}

function hit(key: string, windowMs: number, now: number) {
  const entry = counters.get(key);
  if (entry && entry.resetAt > now) {
    entry.count += 1;
    return;
  }
  if (counters.size >= MAX_KEYS) {
    for (const [k, v] of counters) if (v.resetAt <= now) counters.delete(k);
    if (counters.size >= MAX_KEYS) counters.clear();
  }
  counters.set(key, { count: 1, resetAt: now + windowMs });
}

function undo(key: string) {
  const entry = counters.get(key);
  if (entry && entry.count > 0) entry.count -= 1;
}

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
    const ipKey = `login:${scope}:ip:${req.ip}`;
    const email = emailOf(req);
    const emailKey = email ? `login:${scope}:email:${email}` : null;
    if (current(ipKey, now) >= failuresPerIp || (emailKey && current(emailKey, now) >= failuresPerEmail)) {
      res.set("Retry-After", String(Math.ceil(windowMs / 1000)));
      return res.status(429).json({ error: TOO_MANY });
    }
    // Count the attempt up front so a burst of parallel requests cannot exceed the
    // limit, then give it back unless the credentials were rejected.
    hit(ipKey, windowMs, now);
    if (emailKey) hit(emailKey, windowMs, now);
    res.on("finish", () => {
      if (res.statusCode === 401) return;
      undo(ipKey);
      if (emailKey) {
        if (res.statusCode === 200) counters.delete(emailKey);
        else undo(emailKey);
      }
    });
    next();
  };
}

// Limits account creation per IP.
export function registerRateLimit(req: Request, res: Response, next: NextFunction) {
  const { windowMs, registersPerIp } = settings();
  const now = Date.now();
  const key = `register:ip:${req.ip}`;
  if (current(key, now) >= registersPerIp) {
    res.set("Retry-After", String(Math.ceil(windowMs / 1000)));
    return res.status(429).json({ error: TOO_MANY });
  }
  hit(key, windowMs, now);
  next();
}

// Limits submissions of the public contact form per IP, counting every attempt
// (valid, invalid or honeypot) so the endpoint cannot be used to flood the database.
export function leadRateLimit(req: Request, res: Response, next: NextFunction) {
  const { leadsWindowMs, leadsPerIp } = settings();
  const now = Date.now();
  const key = `lead:ip:${req.ip}`;
  if (current(key, now) >= leadsPerIp) {
    res.set("Retry-After", String(Math.ceil(leadsWindowMs / 1000)));
    return res.status(429).json({ error: TOO_MANY });
  }
  hit(key, leadsWindowMs, now);
  next();
}

export function resetAuthRateLimits() {
  counters.clear();
}
