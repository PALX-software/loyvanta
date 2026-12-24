"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChartIcon, ChatIcon, HelpIcon, LogoutIcon, ReceiptIcon, StorefrontIcon, TagIcon } from "../../components/portal/icons";
import { focusRing } from "../../components/portal/styles";
import { useNavScroll } from "../../components/portal/useNavScroll";
import { RETAILER_TOKEN_KEY } from "../../lib/api";
import { useSessionPlaza } from "../../lib/plaza";
import { useApiResource } from "../../lib/resource";
import { clearSession, useRoleSession } from "../../lib/session";
import { StoreContext } from "./PageHeader";

const navItems = [
  { href: "/comercio/dashboard", icon: ChartIcon, label: "Analíticas" },
  { href: "/comercio/dashboard/compras", icon: ReceiptIcon, label: "Registrar compra" },
  { href: "/comercio/dashboard/promotions", icon: TagIcon, label: "Promociones" },
  { href: "/comercio/dashboard/perfil", icon: StorefrontIcon, label: "Perfil de marca" },
  { href: "/comercio/dashboard/asistente", icon: ChatIcon, label: "Asistente" },
  { href: "/comercio/dashboard/soporte", icon: HelpIcon, label: "Soporte" },
];

function isActive(pathname: string, href: string, root = "/comercio/dashboard") {
  return pathname === href || (href !== root && pathname.startsWith(`${href}/`));
}

export default function ComercioShell({ children }: { children: React.ReactNode }) {
  // Desmonta la vista si la sesión se cierra, vence o cambia en esta u otra pestaña.
  const active = useRoleSession("retailer");
  if (!active) return null;
  return <ComercioDashboard>{children}</ComercioDashboard>;
}

function logout() {
  clearSession("retailer");
}

function Brand() {
  return (
    <Link href="/comercio/dashboard" className={`flex items-center gap-2 rounded-lv-md ${focusRing}`}>
      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lv-md bg-lv-primary text-lv-on-primary">
        <StorefrontIcon className="h-5 w-5" />
      </span>
      <span className="flex flex-col">
        <span className="font-display text-title-lg text-lv-on-surface">Loyvanta</span>
        <span className="text-body-sm text-lv-on-surface-variant">Portal del locatario</span>
      </span>
    </Link>
  );
}

function ComercioDashboard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const navRef = useNavScroll(pathname);
  const plaza = useSessionPlaza(RETAILER_TOKEN_KEY);
  const store = useApiResource<{ store: { name: string } }>("retailer", "/retailer/me").data?.store.name ?? null;

  return (
    <div className="flex min-h-screen flex-col bg-lv-background text-lv-on-surface md:flex-row">
      <aside className="sticky top-0 z-30 flex flex-col border-b border-lv-outline-variant bg-lv-surface-container-lowest md:h-screen md:w-64 md:shrink-0 md:overflow-y-auto md:border-b-0 md:border-r md:px-5 md:py-6">
        <div className="flex items-center justify-between gap-4 px-4 py-2 md:p-0">
          <Brand />
          <button
            type="button"
            onClick={logout}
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
            const active = isActive(pathname, href);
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
          onClick={logout}
          className={`mt-auto hidden min-h-11 items-center gap-3 rounded-lv-md px-3 text-label-lg text-lv-on-surface-variant hover:bg-lv-surface-container-low hover:text-lv-on-surface md:flex ${focusRing}`}
        >
          <LogoutIcon className="h-5 w-5" />
          Cerrar sesión
        </button>
      </aside>

      <main className="min-w-0 flex-1">
        <StoreContext.Provider value={{ store, plaza: plaza?.name ?? null }}>{children}</StoreContext.Provider>
      </main>
    </div>
  );
}
