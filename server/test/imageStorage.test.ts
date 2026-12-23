import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createImageStore, imageMime, imageStorageSettings, MAX_IMAGE_BYTES } from "../src/lib/imageStorage";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aC2kAAAAASUVORK5CYII=", "base64");
const uuid = "cde93a2b-5bc5-44d1-92d0-7d4c7747a5c1";
const config = {
  IMAGE_STORAGE: "supabase",
  LOYVANTA_STORAGE_URL: "https://testproject.supabase.co",
  LOYVANTA_STORAGE_PUBLISHABLE_KEY: "sb_publishable_fake_ci_only",
  LOYVANTA_STORAGE_EMAIL: "storage@example.invalid",
  LOYVANTA_STORAGE_PASSWORD: "fixture-not-a-real-credential",
  LOYVANTA_STORAGE_USER_ID: uuid,
};
function session(userId = uuid) {
  return new Response(JSON.stringify({ access_token: "fake-user-jwt", expires_in: 3600, user: { id: userId } }), {
    status: 200, headers: { "Content-Type": "application/json" }
  });
}

describe("image validation", () => {
  it("recognizes supported file signatures and rejects HTML and oversized files", () => {
    expect(imageMime(png)).toBe("image/png");
    expect(imageMime(Buffer.from([255, 216, 255, 1, 255, 217]))).toBe("image/jpeg");
    expect(imageMime(Buffer.from("RIFF0000WEBPVP8X", "ascii"))).toBe("image/webp");
    expect(() => imageMime(Buffer.from("<svg onload='alert(1)'/>"))).toThrow();
    expect(() => imageMime(Buffer.alloc(MAX_IMAGE_BYTES + 1))).toThrow();
  });
  it("rejects privileged keys and invalid origins", () => {
    expect(() => imageStorageSettings({ ...config, LOYVANTA_STORAGE_PUBLISHABLE_KEY: "sb_secret_fake" })).toThrow();
    expect(() => imageStorageSettings({ ...config, LOYVANTA_STORAGE_URL: "https://testproject.supabase.co.evil.invalid" })).toThrow();
    expect(() => imageStorageSettings({ NODE_ENV: "production" })).toThrow();
  });
});

describe("local storage", () => {
  let dir: string | undefined;
  afterEach(async () => { if (dir) await fs.rm(dir, { recursive: true, force: true }); dir = undefined; });
  it("saves and retrieves a raster file, rejects type mismatch and path traversal", async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "loyvanta-images-"));
    const store = createImageStore({ IMAGE_STORAGE: "local" }, fetch, dir);
    await expect(store.save(png, "image/jpeg")).rejects.toMatchObject({ status: 415 });
    const url = await store.save(png, "image/png");
    expect(url).toMatch(/^\/uploads\/[0-9a-f-]+\.png$/);
    await expect(store.read(url.substring(9))).resolves.toEqual({ bytes: png, mime: "image/png" });
    await expect(store.read("../secret.png")).rejects.toMatchObject({ status: 404 });
    await expect(store.read("00000000-0000-0000-0000-000000000000.png")).rejects.toMatchObject({ status: 404 });
  });
});

describe("private Supabase storage", () => {
  it("uses dedicated Auth JWT, caches login, confines objects to the correct bucket, and preserves the URL contract", async () => {
    const mock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(new Response("{}", { status: 200 }))
      .mockResolvedValueOnce(new Response(new Uint8Array(png), { status: 200 }));
    const store = createImageStore(config, mock);
    const url = await store.save(png, "image/png");
    const key = url.substring(9);
    await expect(store.read(key)).resolves.toEqual({ bytes: png, mime: "image/png" });
    expect(mock).toHaveBeenCalledTimes(3);
    expect(mock.mock.calls[0][0]).toBe(config.LOYVANTA_STORAGE_URL + "/auth/v1/token?grant_type=password");
    expect(mock.mock.calls[1][0]).toBe(config.LOYVANTA_STORAGE_URL + "/storage/v1/object/loyvanta-stores/" + key);
    expect(mock.mock.calls[1][1]).toMatchObject({ method: "POST", headers: {
      Authorization: "Bearer fake-user-jwt", apikey: config.LOYVANTA_STORAGE_PUBLISHABLE_KEY,
      "Content-Type": "image/png", "x-upsert": "false"
    }, redirect: "error" });
    expect(mock.mock.calls[2][0]).toBe(config.LOYVANTA_STORAGE_URL + "/storage/v1/object/authenticated/loyvanta-stores/" + key);
    await expect(store.read("../zeqhora-assets/logo.png")).rejects.toMatchObject({ status: 404 });
    expect(mock).toHaveBeenCalledTimes(3);
  });
  it("refuses to use a session authenticated as any other user", async () => {
    const mock = vi.fn<typeof fetch>().mockResolvedValueOnce(session("00000000-0000-0000-0000-000000000000"));
    await expect(createImageStore(config, mock).save(png, "image/png")).rejects.toMatchObject({ status: 503 });
    expect(mock).toHaveBeenCalledTimes(1);
  });
  it("renews expired credentials once and maps missing assets to 404", async () => {
    const mock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(createImageStore(config, mock).read(uuid + ".png")).rejects.toMatchObject({ status: 404 });
    expect(mock).toHaveBeenCalledTimes(4);
  });
  it("does not serve corrupt or oversized upstream data", async () => {
    const mock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(new Response("<html>not an image</html>"))
      .mockResolvedValueOnce(new Response(new Uint8Array(png), { headers: { "content-length": String(MAX_IMAGE_BYTES + 1) } }));
    const store = createImageStore(config, mock);
    await expect(store.read(uuid + ".png")).rejects.toMatchObject({ status: 404 });
    await expect(store.read(uuid + ".png")).rejects.toMatchObject({ status: 503 });
  });
});

describe("disabled storage", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("is accepted explicitly in any environment, while unknown or missing providers still fail", () => {
    expect(imageStorageSettings({ IMAGE_STORAGE: "disabled", NODE_ENV: "production" })).toEqual({ provider: "disabled" });
    expect(imageStorageSettings({ IMAGE_STORAGE: "disabled" })).toEqual({ provider: "disabled" });
    expect(() => imageStorageSettings({ IMAGE_STORAGE: "off", NODE_ENV: "production" })).toThrow();
    expect(() => imageStorageSettings({ IMAGE_STORAGE: "Disabled" })).toThrow();
    expect(() => imageStorageSettings({ NODE_ENV: "production" })).toThrow();
  });
  it("refuses saves with 503 and reports reads as missing without touching disk or network", async () => {
    const mock = vi.fn<typeof fetch>();
    const spies = [vi.spyOn(fs, "writeFile"), vi.spyOn(fs, "readFile"), vi.spyOn(fs, "stat"), vi.spyOn(fs, "mkdir")];
    const store = createImageStore({ IMAGE_STORAGE: "disabled", NODE_ENV: "production" }, mock, "/nonexistent-loyvanta-dir");
    expect(store.uploadsEnabled).toBe(false);
    await expect(store.save(png, "image/png")).rejects.toMatchObject({ status: 503, message: "La carga de imágenes aún no está disponible" });
    await expect(store.read(uuid + ".png")).rejects.toMatchObject({ status: 404 });
    await expect(store.read("../secret.png")).rejects.toMatchObject({ status: 404 });
    expect(mock).not.toHaveBeenCalled();
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
