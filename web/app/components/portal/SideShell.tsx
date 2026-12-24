"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogoutIcon, StorefrontIcon } from "./icons";
import { focusRing } from "./styles";
import { useNavScroll } from "./useNavScroll";

export interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

function isActive(pathname: string, href: string, root: string) {
  return pathname === href || (href !== root && pathname.startsWith(`${href}/`));
}

/** Marco de los paneles de trabajo: menú lateral en computadora y menú deslizable en celular. */
export default function SideShell({ root, name, navItems, onLogout, children }: {
  /** Página de inicio del panel. */
  root: string;
  name: string;
  navItems: NavItem[];
  onLogout: () => void;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const navRef = useNavScroll(pathname);

  return (
    <div className="flex min-h-screen flex-col bg-lv-background text-lv-on-surface md:flex-row">
      <aside className="sticky top-0 z-30 flex flex-col border-b border-lv-outline-variant bg-lv-surface-container-lowest md:h-screen md:w-64 md:shrink-0 md:overflow-y-auto md:border-b-0 md:border-r md:px-5 md:py-6">
        <div className="flex items-center justify-between gap-4 px-4 py-2 md:p-0">
          <Link href={root} className={`flex items-center gap-2 rounded-lv-md ${focusRing}`}>
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lv-md bg-lv-primary text-lv-on-primary">
              <StorefrontIcon className="h-5 w-5" />
            </span>
            <span className="flex flex-col">
              <span className="font-display text-title-lg text-lv-on-surface">Loyvanta</span>
              <span className="text-body-sm text-lv-on-surface-variant">{name}</span>
            </span>
          </Link>
          <button
            type="button"
            onClick={onLogout}
            aria-label="Cerrar sesión"
            className={`inline-flex h-11 w-11 items-center justify-center rounded-lv-md text-lv-on-surface-variant hover:bg-lv-surface-container-low md:hidden ${focusRing}`}
          >
            <LogoutIcon className="h-5 w-5" />
          </button>
        </div>

        <nav
          ref={navRef}
          aria-label="Navegación principal"
          className="flex gap-1 overflow-x-auto border-t border-lv-outline-variant px-4 py-2 md:mt-8 md:flex-col md:overflow-visible md:border-0 md:p-0"
        >
          {navItems.map(({ href, icon: Icon, label }) => {
            const active = isActive(pathname, href, root);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-11 shrink-0 items-center gap-2 rounded-lv-md px-3 text-label-lg transition-colors duration-150 ease-state-change md:gap-3 ${focusRing} ${
                  active
                    ? "bg-lv-surface-variant text-lv-primary"
                    : "text-lv-on-surface-variant hover:bg-lv-surface-container-low hover:text-lv-on-surface"
                }`}
              >
                <Icon className="h-5 w-5 shrink-0" />
                {label}
              </Link>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={onLogout}
          className={`mt-auto hidden min-h-11 items-center gap-3 rounded-lv-md px-3 text-label-lg text-lv-on-surface-variant hover:bg-lv-surface-container-low hover:text-lv-on-surface md:flex ${focusRing}`}
        >
          <LogoutIcon className="h-5 w-5" />
          Cerrar sesión
        </button>
      </aside>

      <main className="min-w-0 flex-1">{children}</main>
    </div>
  );
}
