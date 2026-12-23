// Multiplicador de puntos de una tienda (pointsPerUnit: puntos por peso de compra).
// Mismo archivo en web/app/lib/multiplier.ts y mobile/src/lib/multiplier.ts; una prueba
// comprueba que sigan iguales.

// Redondeado a un decimal como máximo: 2 → «2», 1.5 → «1.5», 1.25 → «1.3».
export function formatMultiplier(pointsPerUnit: number): string {
  const rounded = Math.round(pointsPerUnit * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

// Solo una tienda que da más de 1 punto por peso (ya redondeado) anuncia su multiplicador.
export function hasMultiplier(pointsPerUnit: number): boolean {
  return Number.isFinite(pointsPerUnit) && Math.round(pointsPerUnit * 10) / 10 > 1;
}

// Insignia «★ GANA 2x», o null si la tienda no tiene multiplicador.
export function multiplierBadge(pointsPerUnit: number): string | null {
  return hasMultiplier(pointsPerUnit) ? `★ GANA ${formatMultiplier(pointsPerUnit)}x` : null;
}
