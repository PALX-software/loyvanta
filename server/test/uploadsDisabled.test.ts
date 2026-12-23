import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import { api, bearer, createAdmin, createRetailer, createStore, resetDb, TEST_PLAZA_ID } from "./helpers";
import { prisma } from "../src/lib/prisma";
import { resetImageStore } from "../src/lib/imageStorage";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aC2kAAAAASUVORK5CYII=", "base64");
const message = "La carga de imágenes aún no está disponible";

beforeAll(() => { process.env.IMAGE_STORAGE = "disabled"; resetImageStore(); });
afterAll(() => { process.env.IMAGE_STORAGE = "local"; resetImageStore(); });
beforeEach(resetDb);
afterEach(() => { vi.restoreAllMocks(); });

describe("uploads with IMAGE_STORAGE=disabled", () => {
  it("advertises the capability so clients can hide upload controls", async () => {
    const res = await api().get("/health").expect(200);
    expect(res.body).toEqual({ ok: true, imageUploads: false });
  });

  it("still requires authentication before revealing storage state", async () => {
    await api().post("/admin/plaza/upload").attach("file", png, { filename: "a.png", contentType: "image/png" }).expect(401);
    await api().post("/retailer/upload").attach("file", png, { filename: "a.png", contentType: "image/png" }).expect(401);
  });

  it("admin plaza upload returns 503 without a URL, disk write, or plaza record", async () => {
    const token = await createAdmin("disabled-admin@example.invalid");
    const write = vi.spyOn(fs, "writeFile");
    const res = await api().post("/admin/plaza/upload").set(bearer(token))
      .attach("file", png, { filename: "logo.png", contentType: "image/png" }).expect(503);
    expect(res.body).toEqual({ error: message });
    expect(write).not.toHaveBeenCalled();
    expect(await prisma.plaza.findUniqueOrThrow({ where: { id: TEST_PLAZA_ID } })).toMatchObject({ name: "Plaza de pruebas", logoUrl: null, facadeUrl: null });
  });

  it("retailer upload returns 503 and leaves the store's images untouched", async () => {
    const store = await createStore();
    const token = await createRetailer(store.id, "disabled-shop@example.invalid");
    const write = vi.spyOn(fs, "writeFile");
    const res = await api().post("/retailer/upload").set(bearer(token))
      .attach("file", png, { filename: "logo.png", contentType: "image/png" }).expect(503);
    expect(res.body).toEqual({ error: message });
    expect(write).not.toHaveBeenCalled();
    const after = await prisma.store.findUniqueOrThrow({ where: { id: store.id } });
    expect(after.logoUrl).toBeNull();
    expect(after.coverUrl).toBeNull();
  });

  it("rejects before the multipart body is parsed (an oversized file still gets 503, not 413)", async () => {
    const token = await createAdmin("disabled-big@example.invalid");
    await api().post("/admin/plaza/upload").set(bearer(token))
      .attach("file", Buffer.alloc(6 * 1024 * 1024), { filename: "big.png", contentType: "image/png" }).expect(503);
  });

  it("serves no images", async () => {
    const read = vi.spyOn(fs, "readFile");
    await api().get("/uploads/cde93a2b-5bc5-44d1-92d0-7d4c7747a5c1.png").expect(404);
    expect(read).not.toHaveBeenCalled();
  });
});
