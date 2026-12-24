/** Condiciones de contratación publicadas: su versión y su página. Sin ellas no se puede contratar. */
export function publishedTerms(env: NodeJS.ProcessEnv = process.env): { version: string; url: string } | null {
  const { BUSINESS_TERMS_VERSION: version, BUSINESS_TERMS_URL: url } = env;
  return version && /^[\w.-]{1,40}$/.test(version) && url && /^https:\/\/[^\s]+$/.test(url) ? { version, url } : null;
}
