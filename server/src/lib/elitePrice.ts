// Única fuente del precio de Loyvanta Elite. Se cobra $199 MXN más IVA (16 %) al mes.
// El cálculo se hace en centavos enteros para no arrastrar errores de punto flotante.
export const ELITE_BASE_CENTS = 19_900;
export const ELITE_IVA_PERCENT = 16;
export const ELITE_TOTAL_CENTS = (ELITE_BASE_CENTS * (100 + ELITE_IVA_PERCENT)) / 100; // 23,084

export const ELITE_BASE_MXN = ELITE_BASE_CENTS / 100; // 199
export const ELITE_IVA_RATE = ELITE_IVA_PERCENT / 100; // 0.16
export const ELITE_TOTAL_MXN = ELITE_TOTAL_CENTS / 100; // 230.84

if (!Number.isInteger(ELITE_TOTAL_CENTS)) throw new Error("El precio de Elite con IVA debe ser un número entero de centavos");

// Compara un monto en pesos (como lo devuelve un proveedor) con el total de Elite, en centavos.
export function isEliteTotalMxn(amount: unknown) {
  return typeof amount === "number" && Number.isFinite(amount) && Math.round(amount * 100) === ELITE_TOTAL_CENTS;
}
