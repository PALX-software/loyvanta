// Afluencia por hora del día agrupada en 12 bloques de 2 horas (00–01, 02–03, …, 22–23):
// cada bloque suma sus dos horas, así ninguna hora queda fuera de la gráfica ni del pico.
export type HourlyVisits = { hour: number; visits: number };
export type HourBucket = { start: number; visits: number };

export const BUCKET_HOURS = 2;

export function hourlyBuckets(traffic: HourlyVisits[]): HourBucket[] {
  const buckets = Array.from({ length: 24 / BUCKET_HOURS }, (_, i) => ({ start: i * BUCKET_HOURS, visits: 0 }));
  for (const { hour, visits } of traffic) {
    if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isFinite(visits)) continue;
    buckets[Math.floor(hour / BUCKET_HOURS)].visits += visits;
  }
  return buckets;
}

/** Visitas del bloque más concurrido (0 si no hay visitas). */
export const peakVisits = (buckets: HourBucket[]) => Math.max(0, ...buckets.map((b) => b.visits));

export const bucketLabel = (start: number) => `${String(start).padStart(2, "0")}:00`;
