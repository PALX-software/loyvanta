import { describe, expect, it } from "vitest";
import {
  ELITE_BASE_CENTS,
  ELITE_BASE_MXN,
  ELITE_IVA_RATE,
  ELITE_TOTAL_CENTS,
  ELITE_TOTAL_MXN,
  isEliteTotalMxn,
} from "../src/lib/elitePrice";
import { ELITE_MP_AMOUNT_MXN, hasEliteTerms } from "../src/lib/mercadopago";
import { ELITE_PRICE_MXN_CENTS } from "../src/lib/stripe";

describe("precio de Elite ($199 + IVA)", () => {
  it("calcula el total con IVA en centavos enteros", () => {
    expect(ELITE_BASE_CENTS).toBe(19900);
    expect((19900 * 116) / 100).toBe(23084);
    expect(ELITE_TOTAL_CENTS).toBe(23084);
    expect(ELITE_BASE_MXN).toBe(199);
    expect(ELITE_IVA_RATE).toBe(0.16);
    expect(ELITE_TOTAL_MXN).toBe(230.84);
  });

  it("Mercado Pago y Stripe cobran el mismo total con IVA", () => {
    expect(ELITE_MP_AMOUNT_MXN).toBe(230.84);
    expect(ELITE_PRICE_MXN_CENTS).toBe(23084);
  });

  it("solo acepta el total exacto como monto de Elite", () => {
    expect(isEliteTotalMxn(230.84)).toBe(true);
    for (const amount of [199, 230.8, 230.85, 23084, "230.84", null, undefined, Number.NaN]) {
      expect(isEliteTotalMxn(amount)).toBe(false);
    }
    const terms = (transaction_amount: number) =>
      hasEliteTerms({ auto_recurring: { frequency: 1, frequency_type: "months", transaction_amount, currency_id: "MXN" } } as never);
    expect(terms(230.84)).toBe(true);
    expect(terms(199)).toBe(false);
  });
});
