// Payment pages the API hands to members. A checkout URL from a provider (or stored from
// one) is only returned when it is https on one of these hosts; anything else would send
// the member to a page we do not control.
const EXACT_HOSTS = new Set(["www.mercadopago.com.mx", "mercadopago.com.mx", "checkout.stripe.com"]);
const SUFFIX_HOSTS = [".mercadopago.com"];

export function isAllowedCheckoutUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2048) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return EXACT_HOSTS.has(host) || SUFFIX_HOSTS.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

export const CHECKOUT_URL_INVALID_BODY = {
  error: "No pudimos abrir la página de pago. Intenta de nuevo en unos minutos.",
  code: "CHECKOUT_UNAVAILABLE",
};

// Stored links (pending checkouts) are dropped instead of returned when not allowed.
export const safeCheckoutUrl = (value: string | null | undefined) => (isAllowedCheckoutUrl(value) ? value : null);
