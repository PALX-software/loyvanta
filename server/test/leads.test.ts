import { createHash } from "crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { api, resetDb } from "./helpers";

beforeEach(async () => {
  await resetDb();
  // Generous limit so the validation cases do not hit it; the rate-limit test lowers it.
  process.env.LEADS_MAX_PER_IP = "1000";
});
afterEach(() => {
  delete process.env.LEADS_MAX_PER_IP;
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
  website: "",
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

  it("silently drops a submission that fills the honeypot", async () => {
    const res = await api().post("/public/leads").send({ ...validLead(), website: "https://spam.example" });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ ok: true });
    expect(await leads()).toHaveLength(0);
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
    ];
    for (const override of cases) {
      const res = await api().post("/public/leads").send({ ...validLead(), ...override });
      expect(res.status, JSON.stringify(Object.keys(override))).toBe(400);
      expect(res.body).toEqual({ error: "Revisa los datos del formulario." });
    }
    expect(await leads()).toHaveLength(0);
  });

  it("rate-limits submissions per IP", async () => {
    process.env.LEADS_MAX_PER_IP = "2";
    expect((await api().post("/public/leads").send(validLead())).status).toBe(201);
    expect((await api().post("/public/leads").send({ ...validLead(), website: "bot" })).status).toBe(201);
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
