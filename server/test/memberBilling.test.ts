import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/lib/prisma";
import { memberBilling } from "../src/lib/memberBilling";
import { api, bearer, registerUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe("los socios no pagan", () => {
  it("el cobro a socios está cerrado de fábrica", () => {
    expect(memberBilling.open).toBe(false);
  });

  it.each(["/member/elite/checkout", "/subscription/checkout", "/member/elite/resume", "/subscription/resume"])(
    "POST %s responde 410 y no llama al proveedor aunque esté configurado",
    async (path) => {
      vi.stubEnv("MERCADOPAGO_ACCESS_TOKEN", "TEST-placeholder-token-not-real");
      vi.stubEnv("MERCADOPAGO_WEBHOOK_SECRET", "mp_webhook_secret_test_only_0001");
      vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_placeholder_not_real");
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      try {
        const { token, userId } = await registerUser();
        const res = await api().post(path).set(bearer(token)).send({});
        expect(res.status).toBe(410);
        expect(res.body).toEqual({ error: "Loyvanta no tiene costo para los socios.", code: "MEMBER_BILLING_CLOSED" });
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(await prisma.subscription.count({ where: { userId } })).toBe(0);
        expect(await prisma.user.findUniqueOrThrow({ where: { id: userId } })).toMatchObject({
          subscriptionStatus: "NONE", stripeCustomerId: null,
        });
      } finally {
        fetchSpy.mockRestore();
        vi.unstubAllEnvs();
      }
    }
  );

  it("no entrega un pago pendiente ni ofrece proveedores aunque estén configurados", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_placeholder_not_real");
    try {
      const { token, userId } = await registerUser();
      await prisma.subscription.create({
        data: { userId, provider: "STRIPE", status: "PENDING", providerCheckoutId: "cs_test_x", checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_x" },
      });
      const read = () => api().get("/member/elite").set(bearer(token));
      const closed = (await read()).body;
      expect(closed).toMatchObject({ pendingCheckout: null, canResume: false, providers: { mercadopago: false, stripe: false } });
      expect(JSON.stringify(closed)).not.toContain("checkout.stripe.com");
      expect((await api().get("/subscription").set(bearer(token))).body.configured).toBe(false);
      // Con el cobro abierto la misma fila sí se ofrece: lo que la oculta es el cierre.
      memberBilling.open = true;
      expect((await read()).body.pendingCheckout).toMatchObject({ provider: "stripe" });
    } finally {
      memberBilling.open = false;
      vi.unstubAllEnvs();
    }
  });

  it("consultar y cancelar siguen disponibles", async () => {
    const { token } = await registerUser();
    expect((await api().get("/member/elite").set(bearer(token))).body).toMatchObject({ status: "NONE", isElite: false });
    expect((await api().post("/member/elite/cancel").set(bearer(token)).send({})).status).not.toBe(410);
  });
});
