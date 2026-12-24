import type { MetadataRoute } from "next";

// Necesario para la exportación estática (Cloudflare Pages).
export const dynamic = "force-static";

const SITE = "https://loyvanta.zeqhora.com";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE}/`, changeFrequency: "monthly", priority: 1 },
    { url: `${SITE}/aviso-de-privacidad/`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${SITE}/eliminar-cuenta/`, changeFrequency: "yearly", priority: 0.3 },
  ];
}
