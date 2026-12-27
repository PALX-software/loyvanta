const EARTH_RADIUS_M = 6371000;

type Point = { latitude: number; longitude: number };
type Placed = { latitude: number | null; longitude: number | null };

function distanceMeters(from: Point, to: Point) {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const a =
    Math.sin(toRad(to.latitude - from.latitude) / 2) ** 2 +
    Math.cos(toRad(from.latitude)) * Math.cos(toRad(to.latitude)) * Math.sin(toRad(to.longitude - from.longitude) / 2) ** 2;
  return EARTH_RADIUS_M * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Locales del más cercano al más lejano; al final, los que no tienen ubicación. Se calcula en el teléfono para no enviar dónde está el socio. */
export function withDistance<T extends Placed>(stores: T[], from: Point): (T & { distanceMeters: number | null })[] {
  return stores
    .map((store) => {
      const { latitude, longitude } = store;
      const known = latitude !== null && longitude !== null;
      return { ...store, distanceMeters: known ? Math.round(distanceMeters(from, { latitude, longitude })) : null };
    })
    .sort((a, b) => (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity) || 0);
}
