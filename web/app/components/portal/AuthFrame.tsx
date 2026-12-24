import Link from "next/link";
import { profileById, PROFILES, type ProfileId } from "../../lib/profiles";
import { StorefrontIcon } from "./icons";
import { amberPill, insetCard, textLink } from "./styles";

/**
 * Marco de las pantallas de acceso: cabecera verde con el logotipo y la tarjeta encima.
 * Con `profile` indica para quién es el acceso y ofrece los de los otros dos perfiles.
 */
export default function AuthFrame({ headline, profile, children }: { headline: string; profile?: ProfileId; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-lv-background">
      <header className="bg-lv-primary px-8 pb-24 pt-8 text-lv-on-primary sm:pt-12">
        <div className="mx-auto w-full max-w-sm">
          <div className="flex items-center justify-between gap-4">
            <p className="flex items-center gap-2 font-display text-title-lg">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-lv-md bg-lv-primary-container text-lv-on-primary-container">
                <StorefrontIcon className="h-5 w-5" />
              </span>
              Loyvanta
            </p>
            {profile && <p className={amberPill}>{profileById(profile).plural}</p>}
          </div>
          <p className="mt-6 font-display text-headline-lg-mobile sm:text-headline-lg">{headline}</p>
        </div>
      </header>
      <main className="mx-auto -mt-16 w-full max-w-md px-4 pb-12">
        {children}
        {profile && <ProfileGuide id={profile} />}
      </main>
    </div>
  );
}

function ProfileGuide({ id }: { id: ProfileId }) {
  const profile = profileById(id);
  return (
    <section aria-labelledby="perfil-titulo" className={`mt-4 p-6 ${insetCard}`}>
      <h2 id="perfil-titulo" className="text-label-lg text-lv-on-surface">Este acceso es para {profile.plural.toLowerCase()}</h2>
      <p className="mt-1 text-body-md text-lv-on-surface-variant">
        {profile.who} {profile.pays}
      </p>
      <ul className="mt-3 border-t border-lv-outline-variant pt-2">
        {PROFILES.filter((p) => p.id !== id).map((p) => (
          <li key={p.id}>
            <Link href={p.loginPath} className={textLink}>Entrar como {p.name.toLowerCase()}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
