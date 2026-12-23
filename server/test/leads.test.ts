import { createHash } from "crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { RateCounters, ipRateKey, setRateLimitCapacityForTests } from "../src/lib/authRateLimit";
import { prisma } from "../src/lib/prisma";
import { HONEYPOT_FIELD, hashIp } from "../src/routes/publicLeads";
import { api, resetDb } from "./helpers";

beforeEach(async () => {
  await resetDb();
  // Generous limit so the validation cases do not hit it; the rate-limit test lowers it.
  process.env.LEADS_MAX_PER_IP = "1000";
});
afterEach(() => {
  for (const name of ["LEADS_MAX_PER_IP", "LEADS_MAX_GLOBAL_PER_HOUR", "LEADS_MAX_PER_EMAIL_PER_DAY", "LOGIN_MAX_FAILURES_PER_IP", "LEAD_IP_HASH_KEY"]) {
    delete process.env[name];
  }
});
afterAll(() => prisma.$disconnect());

const validLead = () => ({
  name: "Mariana López",
  company: "Plaza Las Fuentes",
  city: "Puebla",
  storeCount: 35,
  email: "mariana@plaza.example",
  phone: "+52 222 123 4567",
  role: "PLAZA_ADMIN",
  plan: "PLAZA",
  message: "Queremos una demo para enero.",
  privacyAccepted: true,
  [HONEYPOT_FIELD]: "",
});

const leads = () => prisma.lead.findMany();

describe("POST /public/leads", () => {
  it("stores a valid lead without auth, hashes the IP and echoes nothing back", async () => {
    const res = await api().post("/public/leads").set("User-Agent", "Mozilla/5.0 prueba").send(validLead());
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ ok: true });

    const rows = await leads();
    expect(rows).toHaveLength(1);
    const [lead] = rows;
    expect(lead).toMatchObject({
      name: "Mariana López",
      company: "Plaza Las Fuentes",
      city: "Puebla",
      storeCount: 35,
      email: "mariana@plaza.example",
      phone: "+52 222 123 4567",
      role: "PLAZA_ADMIN",
      plan: "PLAZA",
      message: "Queremos una demo para enero.",
      userAgent: "Mozilla/5.0 prueba",
    });
    expect(lead.privacyAcceptedAt).toBeInstanceOf(Date);
    expect(lead.ipHash).toMatch(/^[0-9a-f]{64}$/);
    // Not the raw IP, nor an unsalted hash of it.
    for (const ip of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
      expect(lead.ipHash).not.toContain(ip);
      expect(lead.ipHash).not.toBe(createHash("sha256").update(ip).digest("hex"));
    }
  });

  it("accepts the minimal form (optional fields empty) and normalizes the e-mail", async () => {
    const res = await api().post("/public/leads").send({
      name: "Luis",
      company: "Café Norte",
      city: "Monterrey",
      email: "  Luis@Cafe.Example ",
      role: "RETAILER",
      phone: "",
      message: "",
      storeCount: null,
      privacyAccepted: true,
    });
    expect(res.status).toBe(201);
    const [lead] = await leads();
    expect(lead).toMatchObject({ email: "luis@cafe.example", phone: null, message: null, storeCount: null, plan: null });
  });

  it("silently drops a submission that fills the honeypot (new or legacy name)", async () => {
    for (const trap of [{ [HONEYPOT_FIELD]: "https://spam.example" }, { website: "https://spam.example" }]) {
      const res = await api().post("/public/leads").send({ ...validLead(), ...trap });
      expect(res.status).toBe(201);
      expect(res.body).toEqual({ ok: true });
    }
    expect(await leads()).toHaveLength(0);
  });

  it("the honeypot field has a meaningless name that autofill does not recognize", () => {
    expect(HONEYPOT_FIELD).not.toMatch(/web|site|url|name|mail|phone|company|city/i);
  });

  it("requires the privacy notice to be accepted", async () => {
    for (const privacyAccepted of [false, undefined, "true"]) {
      const res = await api().post("/public/leads").send({ ...validLead(), privacyAccepted });
      expect(res.status).toBe(400);
    }
    expect(await leads()).toHaveLength(0);
  });

  it("rejects oversize or invalid fields with a generic error that echoes nothing", async () => {
    const cases = [
      { message: "x".repeat(1001) },
      { name: "x".repeat(121) },
      { company: "x".repeat(161) },
      { email: "no-es-correo" },
      { role: "ADMIN" },
      { plan: "GRATIS" },
      { storeCount: -1 },
      { storeCount: 2.5 },
      { storeCount: 100000 },
      { extra: "campo desconocido" },
      // NUL and other controls used to reach Postgres and answer 500.
      { name: "Ana\u0000" },
      { message: "hola\u0000mundo" },
      { city: "Puebla\u0007" },
      { name: "Ana\nLópez" },
      // Only invisible characters: zero-width, BOM, bidi marks, Hangul filler.
      { name: "\u200b\u200c\u200d" },
      { company: "\ufeff\u2060" },
      { city: "\u202e\u202d" },
      { message: "\u2066\u2069\u200f" },
      { name: "\u3164" },
      // Bidi overrides can disguise text even next to visible characters.
      { company: "Plaza \u202egnp.exe" },
      // Phone: digits, spaces, +, parentheses and dashes only, 7 to 40 characters.
      { phone: "123" },
      { phone: "tel:5512345678" },
      { phone: "55 1234 5678 ext 2" },
      { phone: "5".repeat(41) },
    ];
    for (const override of cases) {
      const res = await api().post("/public/leads").send({ ...validLead(), ...override });
      expect(res.status, JSON.stringify(Object.keys(override))).toBe(400);
      expect(res.body).toEqual({ error: "Revisa los datos del formulario." });
    }
    expect(await leads()).toHaveLength(0);
  });

  it("keeps line breaks in the message and accepts common phone formats", async () => {
    for (const phone of ["+52 (55) 1234-5678", "5512345678", "222 123 4567"]) {
      const res = await api().post("/public/leads").send({ ...validLead(), email: `${phone.replace(/\D/g, "")}@ok.example`, phone, message: "Línea 1\nLínea 2" });
      expect(res.status, phone).toBe(201);
    }
    expect(await leads()).toHaveLength(3);
  });

  it("answers 413 (not 500) to a body over 100 KB", async () => {
    const res = await api().post("/public/leads").set("Content-Type", "application/json")
      .send(JSON.stringify({ ...validLead(), message: "x".repeat(150_000) }));
    expect(res.status).toBe(413);
    expect(JSON.stringify(res.body)).not.toContain("xxxx");
    expect(await leads()).toHaveLength(0);
  });

  it("answers 400 (not 500) to malformed JSON", async () => {
    const res = await api().post("/public/leads").set("Content-Type", "application/json").send("{\"name\":");
    expect(res.status).toBe(400);
  });

  it("caps stored leads per e-mail and day with a generic 429", async () => {
    for (let i = 0; i < 3; i++) {
      expect((await api().post("/public/leads").send(validLead())).status).toBe(201);
    }
    const blocked = await api().post("/public/leads").send({ ...validLead(), email: "MARIANA@plaza.example" });
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: "Demasiados intentos. Espera unos minutos y vuelve a intentarlo." });
    expect(await leads()).toHaveLength(3);
    // Another e-mail is still accepted.
    expect((await api().post("/public/leads").send({ ...validLead(), email: "otra@plaza.example" })).status).toBe(201);
  });

  it("caps stored leads globally per hour (LEADS_MAX_GLOBAL_PER_HOUR)", async () => {
    process.env.LEADS_MAX_GLOBAL_PER_HOUR = "2";
    for (const email of ["a@x.example", "b@x.example"]) {
      expect((await api().post("/public/leads").send({ ...validLead(), email })).status).toBe(201);
    }
    const blocked = await api().post("/public/leads").send({ ...validLead(), email: "c@x.example" });
    expect(blocked.status).toBe(429);
    expect(await leads()).toHaveLength(2);
  });

  it("invalid and honeypot submissions do not use up the global or per-e-mail budget", async () => {
    process.env.LEADS_MAX_GLOBAL_PER_HOUR = "1";
    for (let i = 0; i < 5; i++) {
      await api().post("/public/leads").send({ ...validLead(), name: "" });
      await api().post("/public/leads").send({ ...validLead(), [HONEYPOT_FIELD]: "bot" });
    }
    expect((await api().post("/public/leads").send(validLead())).status).toBe(201);
  });

  it("login counters survive a flood of lead submissions", async () => {
    setRateLimitCapacityForTests(5);
    process.env.LOGIN_MAX_FAILURES_PER_IP = "2";
    for (let i = 0; i < 2; i++) {
      const res = await api().post("/auth/login").send({ email: `nadie${i}@test.com`, password: "incorrecta" });
      expect(res.status).toBe(401);
    }
    expect((await api().post("/auth/login").send({ email: "otro@test.com", password: "incorrecta" })).status).toBe(429);
    // Each distinct e-mail adds a key to the lead counters: far more than their capacity.
    for (let i = 0; i < 20; i++) {
      await api().post("/public/leads").send({ ...validLead(), email: `spam${i}@x.example` });
    }
    expect((await api().post("/auth/login").send({ email: "otro@test.com", password: "incorrecta" })).status).toBe(429);
  });

  it("hashes the IP with LEAD_IP_HASH_KEY when set, and treats IPv4-mapped addresses as IPv4", () => {
    const derived = hashIp("203.0.113.7");
    expect(hashIp("::ffff:203.0.113.7")).toBe(derived);
    process.env.LEAD_IP_HASH_KEY = "fixture-lead-ip-key-0123456789abcdef";
    expect(hashIp("203.0.113.7")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashIp("203.0.113.7")).not.toBe(derived);
  });

  it("rate-limits submissions per IP", async () => {
    process.env.LEADS_MAX_PER_IP = "2";
    expect((await api().post("/public/leads").send(validLead())).status).toBe(201);
    expect((await api().post("/public/leads").send({ ...validLead(), [HONEYPOT_FIELD]: "bot" })).status).toBe(201);
    const blocked = await api().post("/public/leads").send(validLead());
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBeDefined();
    expect(await leads()).toHaveLength(1);
  });

  it("has no endpoint to read leads back", async () => {
    await api().post("/public/leads").send(validLead());
    expect((await api().get("/public/leads")).status).toBe(404);
  });
});

describe("ipRateKey", () => {
  it("normalizes IPv4-mapped IPv6 to IPv4 and groups IPv6 by /64", () => {
    expect(ipRateKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(ipRateKey("::FFFF:203.0.113.7")).toBe("203.0.113.7");
    expect(ipRateKey("203.0.113.7")).toBe("203.0.113.7");
    const key = ipRateKey("2001:db8:1:2:3:4:5:6");
    expect(key).toBe("2001:db8:1:2::/64");
    for (const same of ["2001:db8:1:2::1", "2001:0DB8:0001:0002:ffff:ffff:ffff:ffff", "2001:db8:1:2:0:0:0:0"]) {
      expect(ipRateKey(same)).toBe(key);
    }
    expect(ipRateKey("2001:db8:1:3::1")).not.toBe(key);
    expect(ipRateKey("2001:db8::")).toBe("2001:db8:0:0::/64");
    expect(ipRateKey("64:ff9b::203.0.113.7")).toBe("64:ff9b:0:0::/64");
    expect(ipRateKey(undefined)).toBe("unknown");
  });
});

describe("RateCounters", () => {
  it("when full evicts expired entries first, then only the oldest, never everything", () => {
    const counters = new RateCounters(3);
    counters.hit("a", 1000, 0);
    counters.hit("b", 1000, 0);
    counters.hit("c", 1000, 0);
    counters.hit("d", 1000, 10);
    expect(counters.size).toBe(3);
    expect(counters.current("a", 10)).toBe(0);
    expect(counters.current("b", 10)).toBe(1);
    expect(counters.current("d", 10)).toBe(1);
    // Expired entries go before any live one.
    counters.hit("e", 1000, 1005);
    expect(counters.current("d", 1005)).toBe(1);
    expect(counters.current("e", 1005)).toBe(1);
  });

  it("a key that restarts its window moves to the newest end", () => {
    const counters = new RateCounters(2);
    counters.hit("a", 100, 0);
    counters.hit("b", 1000, 50);
    counters.hit("a", 1000, 200); // window of "a" expired: restarts as newest
    counters.hit("c", 1000, 210); // evicts "b" (oldest live), not "a"
    expect(counters.current("a", 210)).toBe(1);
    expect(counters.current("b", 210)).toBe(0);
  });
});
