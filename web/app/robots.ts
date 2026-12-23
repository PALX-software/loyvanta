import type { MetadataRoute } from "next";

// Necesario para la exportación estática (Cloudflare Pages).
export const dynamic = "force-static";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      // Los portales de socio, locatario, administración y plataforma no se indexan.
      disallow: ["/admin/", "/comercio/", "/miembro/", "/superadmin/"],
    },
    sitemap: "https://loyvanta.zeqhora.com/sitemap.xml",
  };
}
