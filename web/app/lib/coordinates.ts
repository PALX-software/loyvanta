// Coordenadas de un local. Sin dependencias, para probarlo con `node --test` (scripts/coordinates.test.mjs).

export interface Coordinates {
  latitude: number;
  longitude: number;
}

/** Lee «19.041400, -98.206300», como lo copia Google Maps. Devuelve null si no son coordenadas válidas. */
export function parseCoordinates(text: string): Coordinates | null {
  const match = /^\s*\(?\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*\)?\s*$/.exec(text);
  if (!match) return null;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
}

export function formatCoordinates({ latitude, longitude }: Coordinates): string {
  return `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
}
