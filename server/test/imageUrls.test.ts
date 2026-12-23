import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createAdmin, createRetailer, createStore, resetDb, TEST_PLAZA_ID } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const uploaded = "/uploads/cde93a2b-5bc5-44d1-92d0-7d4c7747a5c1.png";

// Solo se aceptan rutas que devuelve el endpoint de carga; todo lo demás sería un rastreador
// externo, un esquema peligroso o un intento de salir de /uploads.
const rejected = [
  "https://evil.example/pixel.png",
  "http://evil.example/uploads/cde93a2b-5bc5-44d1-92d0-7d4c7747a5c1.png",
  "//evil.example/uploads/cde93a2b-5bc5-44d1-92d0-7d4c7747a5c1.png",
  "javascript:alert(1)",
  "data:image/png;base64,iVBORw0KGgo=",
  "/uploads/../../etc/passwd.png",
  "/uploads/cde93a2b-5bc5-44d1-92d0-7d4c7747a5c1.svg",
  "/uploads/cde93a2b-5bc5-44d1-92d0-7d4c7747a5c1.png?track=1",
  "/uploads/cde93a2b-5bc5-44d1-92d0-7d4c7747a5c1.png/x",
  " /uploads/cde93a2b-5bc5-44d1-92d0-7d4c7747a5c1.png",
  "/uploads/logo.png",
  // La ruta y la clave UUID son sensibles a mayúsculas, como las genera save().
  "/UPLOADS/cde93a2b-5bc5-44d1-92d0-7d4c7747a5c1.png",
  "/Uploads/cde93a2b-5bc5-44d1-92d0-7d4c7747a5c1.png",
  "/uploads/CDE93A2B-5BC5-44D1-92D0-7D4C7747A5C1.png",
  "/uploads/cde93a2b-5bc5-44d1-92d0-7d4c7747a5c1.PNG",
];

describe("URLs de imagen en perfiles", () => {
  it("PATCH /admin/plaza rechaza URLs externas o peligrosas sin guardar nada", async () => {
    const token = await createAdmin();
    for (const value of rejected) {
      for (const field of ["logoUrl", "facadeUrl"]) {
        const res = await api().patch("/admin/plaza").set(bearer(token)).send({ name: "Plaza", [field]: value });
        expect(res.status, `${field}=${value}`).toBe(400);
      }
    }
    expect(await prisma.plaza.findUniqueOrThrow({ where: { id: TEST_PLAZA_ID } })).toMatchObject({ name: "Plaza de pruebas", logoUrl: null, facadeUrl: null });
  });

  it("PATCH /admin/plaza acepta una carga propia, vacío o null", async () => {
    const token = await createAdmin();
    let res = await api().patch("/admin/plaza").set(bearer(token)).send({ logoUrl: uploaded, facadeUrl: "" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ logoUrl: uploaded, facadeUrl: "" });
    res = await api().patch("/admin/plaza").set(bearer(token)).send({ logoUrl: null });
    expect(res.status).toBe(200);
    expect(res.body.logoUrl).toBeNull();
  });

  it("PATCH /retailer/store rechaza URLs externas o peligrosas y conserva las imágenes", async () => {
    const store = await createStore();
    await prisma.store.update({ where: { id: store.id }, data: { logoUrl: uploaded } });
    const token = await createRetailer(store.id);
    for (const value of rejected) {
      for (const field of ["logoUrl", "coverUrl"]) {
        const res = await api().patch("/retailer/store").set(bearer(token)).send({ [field]: value });
        expect(res.status, `${field}=${value}`).toBe(400);
      }
    }
    const after = await prisma.store.findUniqueOrThrow({ where: { id: store.id } });
    expect(after.logoUrl).toBe(uploaded);
    expect(after.coverUrl).toBeNull();
  });

  it("PATCH /retailer/store acepta una carga propia y vacío", async () => {
    const store = await createStore();
    const token = await createRetailer(store.id);
    const legacy = "/uploads/1734912000000-123456.JPEG";
    const res = await api().patch("/retailer/store").set(bearer(token)).send({ logoUrl: legacy, coverUrl: "" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ logoUrl: legacy, coverUrl: "" });
  });

  it("POST /admin/stores rechaza URLs externas o peligrosas sin crear el comercio", async () => {
    const token = await createAdmin();
    for (const value of rejected) {
      for (const field of ["logoUrl", "coverUrl"]) {
        const res = await api().post("/admin/stores").set(bearer(token)).send({ name: "Comercio", category: "Moda", [field]: value });
        expect(res.status, `${field}=${value}`).toBe(400);
      }
    }
    expect(await prisma.store.count()).toBe(0);
    const ok = await api().post("/admin/stores").set(bearer(token)).send({ name: "Comercio", category: "Moda", logoUrl: uploaded });
    expect(ok.status).toBe(201);
  });
});
