import type { Metadata } from "next";
import { Fraunces, JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

// Tipografías del sistema de Stitch (design/tokens.json → fontFamily).
const fraunces = Fraunces({
  variable: "--font-fraunces",
  subsets: ["latin", "latin-ext"],
  display: "swap",
});

const plusJakartaSans = Plus_Jakarta_Sans({
  variable: "--font-plus-jakarta-sans",
  subsets: ["latin", "latin-ext"],
  display: "swap",
});

const jetBrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin", "latin-ext"],
  display: "swap",
});

const TITLE = "Loyvanta — Programa de lealtad para plazas comerciales en México";
const DESCRIPTION =
  "Programa de lealtad por puntos para plazas comerciales: tus visitantes suman puntos en cada local participante y los canjean dentro de la plaza. Mide visitas y recompras por local sin instalar nada en caja.";

export const metadata: Metadata = {
  metadataBase: new URL("https://loyvanta.zeqhora.com"),
  title: { default: TITLE, template: "%s · Loyvanta" },
  description: DESCRIPTION,
  applicationName: "Loyvanta",
  openGraph: {
    type: "website",
    locale: "es_MX",
    siteName: "Loyvanta by Zeqhora",
    title: TITLE,
    description: DESCRIPTION,
    url: "/",
    images: [{ url: "/og.png", width: 1200, height: 630, alt: "Loyvanta, programa de lealtad para plazas comerciales" }],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: ["/og.png"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="es-MX"
      className={`${fraunces.variable} ${plusJakartaSans.variable} ${jetBrainsMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-mp-surface font-sans text-lv-on-surface">{children}</body>
    </html>
  );
}
