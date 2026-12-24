"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { StorefrontIcon } from "../../components/portal/icons";
import { focusRing } from "../../components/portal/styles";
import { useRoleSession } from "../../lib/session";
import { initials, useMemberResource, WalletContext, type WalletData } from "./memberData";

const navItems = [
  { href: "/miembro/dashboard", label: "Inicio" },
  { href: "/miembro/dashboard/directorio", label: "Directorio" },
  { href: "/miembro/dashboard/billetera", label: "Billetera" },
  { href: "/miembro/dashboard/campanas", label: "Campañas" },
  { href: "/miembro/dashboard/asistente", label: "Asistente" },
];
const PROFILE = "/miembro/dashboard/perfil";

function isActive(pathname: string, href: string, root = "/miembro/dashboard") {
  return pathname === href || (href !== root && pathname.startsWith(`${href}/`));
}

export default function MiembroShell({ children }: { children: React.ReactNode }) {
  const active = useRoleSession("member");

  // Desmonta también los diálogos y el historial al cambiar la cuenta en otra pestaña.
  if (!active) return null;
  return <MemberDashboard>{children}</MemberDashboard>;
}

function MemberDashboard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const wallet = useMemberResource<WalletData>("/wallet", pathname);
  const profile = wallet.data;
  const navRef = useRef<HTMLElement>(null);

  // En pantallas angostas la navegación se desliza: la sección actual queda siempre a la vista.
  useEffect(() => {
    const nav = navRef.current;
    const current = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav && current) nav.scrollLeft = current.offsetLeft - nav.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2;
  }, [pathname]);

  return (
    <div className="flex min-h-screen flex-col bg-lv-background">
      <header className="sticky top-0 z-30 border-b border-lv-outline-variant bg-lv-surface-container-lowest">
        {/* En celular la navegación baja a su propia fila; en escritorio queda junto al logotipo. */}
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 px-4 sm:px-8 md:h-16 md:flex-nowrap">
          <Link href="/miembro/dashboard" className={`flex shrink-0 items-center gap-2 rounded-lv-md py-3 md:py-0 ${focusRing}`}>
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-lv-md bg-lv-primary text-lv-on-primary">
              <StorefrontIcon className="h-5 w-5" />
            </span>
            <span className="font-display text-title-lg text-lv-on-surface">Loyvanta</span>
          </Link>

          <nav
            ref={navRef}
            aria-label="Navegación principal"
            className="order-last -mx-4 flex w-screen justify-between gap-1 overflow-x-auto border-t border-lv-outline-variant px-4 py-2 sm:-mx-8 sm:px-8 md:order-none md:mx-0 md:w-auto md:flex-1 md:justify-start md:border-0 md:px-0"
          >
            {navItems.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`whitespace-nowrap rounded-lv-md px-2 py-3 text-label-md transition-colors duration-150 ease-state-change md:px-3 md:py-2 md:text-label-lg ${focusRing} ${
                    active
                      ? "bg-lv-surface-variant text-lv-primary"
                      : "text-lv-on-surface-variant hover:bg-lv-surface-container-low hover:text-lv-on-surface"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <Link
            href={PROFILE}
            aria-label={profile ? `Mi perfil: ${profile.name}` : "Mi perfil"}
            aria-current={isActive(pathname, PROFILE) ? "page" : undefined}
            className={`flex min-w-0 shrink items-center gap-2 rounded-lv-full border px-3 py-2 text-label-lg text-lv-on-surface transition-colors duration-150 ease-state-change hover:bg-lv-surface-container ${focusRing} ${
              isActive(pathname, PROFILE) ? "border-lv-primary bg-lv-surface-variant" : "border-lv-outline-variant bg-lv-surface-container-low"
            }`}
          >
            <span aria-hidden className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lv-full bg-lv-primary text-label-sm text-lv-on-primary">
              {profile ? initials(profile.name) : "·"}
            </span>
            {/* En celular solo el primer nombre, para que quepa junto al logotipo. */}
            <span className="max-w-24 truncate sm:hidden">{profile ? profile.name.split(" ")[0] : "Mi perfil"}</span>
            <span className="hidden max-w-40 truncate sm:inline">{profile ? profile.name : "Mi perfil"}</span>
          </Link>
        </div>
      </header>

      <main className="flex-1"><WalletContext.Provider value={wallet}>{children}</WalletContext.Provider></main>
    </div>
  );
}
