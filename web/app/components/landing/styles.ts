// Utilidades de la landing sin JSX ni dependencias (se prueban con node --test).

/** Precio con 16 % de IVA, calculado en centavos enteros (sin redondeos de punto flotante). */
export function withIva(pesos: number) {
  const total = Math.round((Math.round(pesos * 100) * 116) / 100);
  return `$${Math.floor(total / 100).toLocaleString("es-MX")}.${String(total % 100).padStart(2, "0")}`;
}

/** Anillo de foco visible; en la tarjeta oscura se usa uno claro. */
export const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lv-primary focus-visible:ring-offset-2 focus-visible:ring-offset-lv-surface-container-lowest";
