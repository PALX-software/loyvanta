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
    TOTP_ENCRYPTION_KEY: "another-long-test-key-not-a-real-credential",
    DATABASE_URL: "postgresql://loyvanta_api:example@example.com:5432/postgres?schema=loyvanta&sslmode=require",
    CLIENT_URL: "https://loyvanta.example.com",
    CORS_ALLOWED_ORIGINS: "https://admin.example.com",
    IMAGE_STORAGE: "local",
    LOCAL_UPLOADS_PERSISTENT: "true",
  };
  it("requires its own TOTP_ENCRYPTION_KEY of at least 32 characters", () => {
    const { TOTP_ENCRYPTION_KEY: _omit, ...withoutKey } = valid;
    expect(() => assertProductionEnvironment(withoutKey)).toThrow(/TOTP_ENCRYPTION_KEY/);
    expect(() => assertProductionEnvironment({ ...valid, TOTP_ENCRYPTION_KEY: "short" })).toThrow(/TOTP_ENCRYPTION_KEY/);
    expect(() => assertProductionEnvironment({ ...valid, TOTP_ENCRYPTION_KEY: valid.JWT_SECRET })).toThrow(/TOTP_ENCRYPTION_KEY/);
    expect(() => assertProductionEnvironment(valid)).not.toThrow();
  });

  it("requires the Mercado Pago webhook secret only once Mercado Pago is enabled", () => {
    expect(() => assertProductionEnvironment({ ...valid, MERCADOPAGO_ACCESS_TOKEN: "placeholder-token" })).toThrow(/MERCADOPAGO/);
    expect(() => assertProductionEnvironment({ ...valid, MERCADOPAGO_WEBHOOK_SECRET: "placeholder-secret-1234" })).toThrow(/MERCADOPAGO/);
    expect(() => assertProductionEnvironment({ ...valid, MERCADOPAGO_ACCESS_TOKEN: "placeholder-token", MERCADOPAGO_WEBHOOK_SECRET: "short" })).toThrow(/MERCADOPAGO/);
    expect(() => assertProductionEnvironment({ ...valid, MERCADOPAGO_ACCESS_TOKEN: "placeholder-token", MERCADOPAGO_WEBHOOK_SECRET: "placeholder-secret-1234" })).not.toThrow();
  });
  it("accepts a restricted, TLS database connection and HTTPS origins", () => {
    expect(() => assertProductionEnvironment(valid)).not.toThrow();
    expect(allowedOrigins(valid)).toEqual(["https://loyvanta.example.com", "https://admin.example.com"]);
  });
  it("rejects a connection to public, a legacy schema, and an elevated Postgres login", () => {
    expect(() => assertProductionEnvironment({ ...valid, DATABASE_URL: valid.DATABASE_URL.replace("schema=loyvanta", "schema=public") })).toThrow();
    expect(() => assertProductionEnvironment({ ...valid, DATABASE_URL: valid.DATABASE_URL.replace("schema=loyvanta", "schema=elevva") })).toThrow();
    expect(() => assertProductionEnvironment({ ...valid, DATABASE_URL: valid.DATABASE_URL.replace("loyvanta_api", "postgres") })).toThrow();
    expect(() => assertProductionEnvironment({ ...valid, DATABASE_URL: valid.DATABASE_URL.replace("loyvanta_api", "loyvanta_api%E0") })).toThrow(/DATABASE_URL/);
    for (const login of ["supabase_admin", "service_role", "authenticator", "loyvanta_runtime", "loyvanta_api_admin", "postgres.loyvanta_api"]) {
      expect(() => assertProductionEnvironment({ ...valid, DATABASE_URL: valid.DATABASE_URL.replace("loyvanta_api", login) })).toThrow(/loyvanta_api login/);
    }
    expect(() => assertProductionEnvironment({
      ...valid,
      DATABASE_URL: "postgresql://loyvanta_api.abcdefghijklmnopqrst:example@aws-0-us-east-1.pooler.supabase.com:5432/postgres?schema=loyvanta&sslmode=require",
    })).not.toThrow();
  });
  it.each([
    "postgresql://loyvanta_api:example@db.xbdowxyqbukfeewmimgo.supabase.co:5432/postgres?schema=loyvanta&sslmode=require",
    "postgresql://loyvanta_api.xbdowxyqbukfeewmimgo:example@aws-0-us-west-2.pooler.supabase.com:5432/postgres?schema=loyvanta&sslmode=require",
  ])("rejects the shared Zeqhora project even with a restricted login", (DATABASE_URL) => {
    expect(() => assertProductionEnvironment({ ...valid, DATABASE_URL })).toThrow(/shared Zeqhora database/);
  });
  it("rejects Storage Auth from the shared Zeqhora project", () => {
    expect(() => assertProductionEnvironment({
      ...valid,
      IMAGE_STORAGE: "supabase",
      LOYVANTA_STORAGE_URL: "https://xbdowxyqbukfeewmimgo.supabase.co",
      LOYVANTA_STORAGE_PUBLISHABLE_KEY: "sb_publishable_test",
      LOYVANTA_STORAGE_EMAIL: "storage@example.invalid",
      LOYVANTA_STORAGE_PASSWORD: "test-only",
      LOYVANTA_STORAGE_USER_ID: "12345678-1234-1234-1234-123456789012",
    })).toThrow(/shared Zeqhora Auth/);
  });
  it("rejects ephemeral production storage and missing Supabase credentials", () => {
    expect(() => assertProductionEnvironment({ ...valid, LOCAL_UPLOADS_PERSISTENT: "false" })).toThrow();
    expect(() => assertProductionEnvironment({ ...valid, IMAGE_STORAGE: "supabase" })).toThrow();
  });
  it("accepts explicitly disabled image storage but never defaults to it", () => {
    const { LOCAL_UPLOADS_PERSISTENT: _persistent, ...base } = valid;
    expect(() => assertProductionEnvironment({ ...base, IMAGE_STORAGE: "disabled" })).not.toThrow();
    const { IMAGE_STORAGE: _storage, ...unset } = base;
    expect(() => assertProductionEnvironment(unset)).toThrow(/IMAGE_STORAGE/);
    expect(() => assertProductionEnvironment({ ...base, IMAGE_STORAGE: "none" })).toThrow(/IMAGE_STORAGE/);
  });
  it("rejects short JWT secrets, and HTTP origins", () => {
    expect(() => assertProductionEnvironment({ ...valid, JWT_SECRET: "change-me" })).toThrow();
    expect(() => assertProductionEnvironment({ ...valid, CLIENT_URL: "http://loyvanta.example.com" })).toThrow();
  });
});
