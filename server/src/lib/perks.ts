export const MAX_PERKS = 10;

/** Servicios destacados de un local: se guardan en un texto separado por comas. */
export function perkList(perks: string | null): string[] {
  return (perks ?? "").split(",").map((p) => p.trim()).filter(Boolean);
}
