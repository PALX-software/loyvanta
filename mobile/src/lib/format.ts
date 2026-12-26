/** «1,250 pts». */
export function pts(n: number) {
  return `${n.toLocaleString("es-MX")} pts`;
}

/** «20 ene 2027», en la hora de la plaza: una vigencia termina al final de ese día ahí. */
export function longDate(iso: string) {
  return new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Mexico_City" });
}

/** «450 m» o «1.2 km»; null si no se conoce la distancia. */
export function distance(meters: number | null) {
  if (meters == null) return null;
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
}
