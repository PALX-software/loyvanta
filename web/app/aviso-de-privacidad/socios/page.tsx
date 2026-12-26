import type { Metadata } from "next";
import Link from "next/link";
import NoticeGate from "../../components/portal/NoticeGate";
import { PRIVACY_EMAIL } from "../pending";
import MemberNotice from "./MemberNotice";

export const metadata: Metadata = {
  title: "Aviso de privacidad para socios",
  description: "Qué datos usa Loyvanta en tu cuenta de socio y cómo ejercer tus derechos.",
  alternates: { canonical: "/aviso-de-privacidad/socios/" },
  // Hasta que se publique no debe aparecer en buscadores.
  robots: { index: false },
};

export default function AvisoSocios() {
  return (
    <div className="flex min-h-screen flex-col bg-lv-surface font-body text-lv-on-surface">
      <header className="border-b border-lv-outline-variant bg-lv-surface-container-lowest">
        <div className="mx-auto flex h-16 max-w-[820px] items-center px-4 md:px-8">
          <Link href="/" className="font-display text-title-lg">Loyvanta</Link>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-[820px] flex-1 flex-col gap-8 px-4 py-8 md:px-8 md:py-12">
        <h1 className="text-balance font-display text-headline-lg-mobile md:text-headline-lg">Aviso de privacidad para socios</h1>
        <NoticeGate closed={`Este aviso todavía no está publicado. Si tienes una duda sobre tus datos, escribe a ${PRIVACY_EMAIL}.`}>
          <MemberNotice />
        </NoticeGate>
      </main>
    </div>
  );
}
