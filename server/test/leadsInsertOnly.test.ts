import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The production runtime role only has INSERT on "Lead" (infra/supabase/dedicated-setup.py).
// This file runs the real route with a Prisma client connected as a role with exactly that
// privilege, so a change that needs SELECT/UPDATE (create() with RETURNING, upsert, reads)
// fails here instead of in production.
const ROLE = `lead_insert_only_${process.pid}`;
const PASSWORD = "fixture-insert-only";

const restrictedUrl = vi.hoisted(() => {
  const url = new URL(process.env.DATABASE_URL!);
  url.username = `lead_insert_only_${process.pid}`;
  url.password = "fixture-insert-only";
  return url.toString();
});

vi.mock("../src/lib/prisma", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  return { prisma: new Client({ datasourceUrl: restrictedUrl }) };
});

const owner = new PrismaClient();
const schema = new URL(process.env.DATABASE_URL!).searchParams.get("schema") ?? "public";
let app: typeof import("../src/app").default;
let restricted: PrismaClient;

beforeAll(async () => {
  await owner.$executeRawUnsafe(`DROP ROLE IF EXISTS ${ROLE}`);
  await owner.$executeRawUnsafe(`CREATE ROLE ${ROLE} LOGIN PASSWORD '${PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE`);
  await owner.$executeRawUnsafe(`GRANT USAGE ON SCHEMA "${schema}" TO ${ROLE}`);
  await owner.$executeRawUnsafe(`GRANT INSERT ON "${schema}"."Lead" TO ${ROLE}`);
  await owner.$executeRawUnsafe(`TRUNCATE "${schema}"."Lead"`);
  app = (await import("../src/app")).default;
  restricted = (await import("../src/lib/prisma")).prisma as unknown as PrismaClient;
  (await import("../src/lib/authRateLimit")).resetAuthRateLimits();
});

afterAll(async () => {
  await restricted?.$disconnect();
  await owner.$executeRawUnsafe(`TRUNCATE "${schema}"."Lead"`);
  await owner.$executeRawUnsafe(`REVOKE ALL ON "${schema}"."Lead" FROM ${ROLE}`);
  await owner.$executeRawUnsafe(`REVOKE ALL ON SCHEMA "${schema}" FROM ${ROLE}`);
  await owner.$executeRawUnsafe(`DROP ROLE IF EXISTS ${ROLE}`);
  await owner.$disconnect();
});

describe("POST /public/leads with an INSERT-only database role", () => {
  it("the role really cannot read the table", async () => {
    await expect(restricted.lead.findMany()).rejects.toThrow();
  });

  it("stores the lead", async () => {
    const res = await request(app).post("/public/leads").send({
      name: "Mariana López",
      company: "Plaza Las Fuentes",
      city: "Puebla",
      email: "mariana@plaza.example",
      role: "PLAZA_ADMIN",
      privacyAccepted: true,
    });
    expect(res.status).toBe(201);
    expect(await owner.lead.count()).toBe(1);
  });
});

describe("lead access in src/", () => {
  it("only uses prisma.lead.createMany (plain INSERT without RETURNING)", () => {
    const root = path.join(__dirname, "..", "src");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|js|mjs)$/.test(entry.name)) files.push(full);
      }
    };
    walk(root);
    const offenders: string[] = [];
    for (const file of files) {
      const source = fs.readFileSync(file, "utf8");
      for (const match of source.matchAll(/\.lead\s*\.\s*(\w+)/g)) {
        if (match[1] !== "createMany") offenders.push(`${path.relative(root, file)}: lead.${match[1]}`);
      }
      if (/"Lead"/.test(source) && /\$(query|execute)Raw/.test(source)) offenders.push(`${path.relative(root, file)}: raw SQL on "Lead"`);
    }
    expect(offenders).toEqual([]);
  });
});
