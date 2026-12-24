import { z } from "zod";

// Today or later. The web sends the end of the chosen local day; clients that send UTC
// midnight need one day of time-zone lag before "today" in UTC.
export const expiresAtSchema = z.string().refine((value) => {
  const time = new Date(value).getTime();
  const startOfUtcDay = new Date(new Date().toISOString().slice(0, 10)).getTime();
  return Number.isFinite(time) && time < Date.UTC(10000, 0, 1) && time >= startOfUtcDay - 24 * 60 * 60 * 1000;
}, "La vigencia debe ser una fecha válida a partir de hoy");
