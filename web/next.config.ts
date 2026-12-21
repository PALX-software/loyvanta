import type { NextConfig } from "next";

const staticExport = process.env.LOYVANTA_STATIC_EXPORT === "1";

if (staticExport) {
  const value = process.env.NEXT_PUBLIC_API_URL;
  let url: URL | undefined;
  try {
    if (value) url = new URL(value);
  } catch {
    // Report a configuration error below.
  }
  if (!url || url.protocol !== "https:" || url.username || url.password ||
      url.search || url.hash || url.pathname !== "/" ||
      value !== url.origin) {
    throw new Error("Static export requires NEXT_PUBLIC_API_URL to be an HTTPS origin without a trailing slash.");
  }
}

const nextConfig: NextConfig = staticExport
  ? {
      output: "export",
      trailingSlash: true,
      images: { unoptimized: true },
    }
  : {};

export default nextConfig;
