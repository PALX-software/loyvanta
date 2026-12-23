import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import { api, bearer, createAdmin, resetDb } from "./helpers";
import { uploadsDir } from "../src/lib/imageStorage";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aC2kAAAAASUVORK5CYII=", "base64");
let token: string;
let saved: string | undefined;
beforeAll(async () => {
  await resetDb();
  token = await createAdmin("upload-test@example.invalid");
});
afterAll(async () => { if (saved) await fs.unlink(path.join(uploadsDir, saved.substring(9))).catch(() => {}); });

describe("image upload and retrieval", () => {
  it("requires an admin or retailer token and rejects fake images", async () => {
    await api().post("/admin/plaza/upload").attach("file", png, { filename: "a.png", contentType: "image/png" }).expect(401);
    await api().post("/admin/plaza/upload").set(bearer(token))
      .attach("file", Buffer.from("<svg/>"), { filename: "a.png", contentType: "image/png" }).expect(415);
  });
  it("preserves the public image URL contract and serves with correct content type", async () => {
    const result = await api().post("/admin/plaza/upload").set(bearer(token))
      .attach("file", png, { filename: "logo.png", contentType: "image/png" }).expect(200);
    saved = result.body.url;
    expect(saved).toMatch(/^\/uploads\/[0-9a-f-]+\.png$/);
    const image = await api().get(saved!).expect("Content-Type", /image\/png/).expect("X-Content-Type-Options", "nosniff").expect(200);
    expect(image.body).toEqual(png);
    await api().get("/uploads/config.json").expect(404);
  });
});
