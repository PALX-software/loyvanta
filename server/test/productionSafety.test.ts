import { describe, expect, it } from "vitest";
import { assertLocalDatabaseUrl } from "../src/lib/databaseSafety";
import { allowedOrigins, assertProductionEnvironment } from "../src/lib/productionConfig";

describe("local database safety", () => {
  it("allows the expected local PostgreSQL database", () => {
    expect(() => assertLocalDatabaseUrl("postgresql://demo:demo@localhost:5432/loyvanta_test?schema=public", "loyvanta_test")).not.toThrow();
  });
  it.each([
    "postgresql://demo:demo@localhost:5432/postgres?schema=public",
    "postgresql://demo:demo@example.com:5432/loyvanta_test?schema=public",
    "postgresql://demo:demo@localhost:5432/loyvanta_test?schema=loyvanta",
    undefined,
  ])("refuses unsafe or invalid connection %s", (url) => {
    expect(() => assertLocalDatabaseUrl(url, "loyvanta_test")).toThrow();
  });
});

describe("production config", () => {
  const valid = {
    NODE_ENV: "production",
    JWT_SECRET: "a-long-test-secret-not-a-real-credential-123",
    DATABASE_URL: "postgresql://loyvanta_app:example@example.com:5432/postgres?schema=loyvanta&sslmode=require",
    CLIENT_URL: "https://loyvanta.example.com",
    CORS_ALLOWED_ORIGINS: "https://admin.example.com",
    IMAGE_STORAGE: "local",
    LOCAL_UPLOADS_PERSISTENT: "true",
  };
  it("accepts a restricted, TLS database connection and HTTPS origins", () => {
    expect(() => assertProductionEnvironment(valid)).not.toThrow();
    expect(allowedOrigins(valid)).toEqual(["https://loyvanta.example.com", "https://admin.example.com"]);
  });
  it("rejects a connection to public, a legacy schema, and an elevated Postgres login", () => {
    expect(() => assertProductionEnvironment({ ...valid, DATABASE_URL: valid.DATABASE_URL.replace("schema=loyvanta", "schema=public") })).toThrow();
    expect(() => assertProductionEnvironment({ ...valid, DATABASE_URL: valid.DATABASE_URL.replace("schema=loyvanta", "schema=elevva") })).toThrow();
    expect(() => assertProductionEnvironment({ ...valid, DATABASE_URL: valid.DATABASE_URL.replace("loyvanta_app", "postgres") })).toThrow();
  });
  it("rejects ephemeral production storage and missing Supabase credentials", () => {
    expect(() => assertProductionEnvironment({ ...valid, LOCAL_UPLOADS_PERSISTENT: "false" })).toThrow();
    expect(() => assertProductionEnvironment({ ...valid, IMAGE_STORAGE: "supabase" })).toThrow();
  });
  it("rejects public self-scan, short JWT secrets, and HTTP origins", () => {
    expect(() => assertProductionEnvironment({ ...valid, ALLOW_SELF_SCAN: "true" })).toThrow();
    expect(() => assertProductionEnvironment({ ...valid, JWT_SECRET: "change-me" })).toThrow();
    expect(() => assertProductionEnvironment({ ...valid, CLIENT_URL: "http://loyvanta.example.com" })).toThrow();
  });
});
