import { StorefrontIcon } from "./icons";

/** Marco de las pantallas de acceso: cabecera verde con el logotipo y la tarjeta encima. */
export default function AuthFrame({ headline, children }: { headline: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-lv-background">
      <header className="bg-lv-primary px-8 pb-24 pt-8 text-lv-on-primary sm:pt-12">
        <div className="mx-auto w-full max-w-sm">
          <p className="flex items-center gap-2 font-display text-title-lg">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-lv-md bg-lv-primary-container text-lv-on-primary-container">
              <StorefrontIcon className="h-5 w-5" />
            </span>
            Loyvanta
          </p>
          <p className="mt-6 font-display text-headline-lg-mobile sm:text-headline-lg">{headline}</p>
        </div>
      </header>
      <main className="mx-auto -mt-16 w-full max-w-md px-4 pb-12">{children}</main>
    </div>
  );
}
