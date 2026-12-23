"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import PlazaName from "../../components/PlazaName";
import { clearSession, RETAILER_TOKEN_KEY, useRoleSession } from "../../lib/session";

const navItems = [
  { href: "/comercio/dashboard", icon: "📊", label: "Analíticas" },
  { href: "/comercio/dashboard/compras", icon: "🧾", label: "Registrar compra" },
  { href: "/comercio/dashboard/promotions", icon: "📣", label: "Promociones" },
  { href: "/comercio/dashboard/perfil", icon: "🏬", label: "Perfil de marca" },
  { href: "/comercio/dashboard/asistente", icon: "✦", label: "Asistente" },
  { href: "/comercio/dashboard/soporte", icon: "🎧", label: "Soporte" },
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

function ComercioDashboard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  function logout() {
    clearSession("retailer");
  }

  return (
    <div className="flex min-h-screen bg-mp-surface text-black">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-black/5 bg-white px-6 py-8 md:flex">
        <div>
          <p className="text-xl font-black tracking-tight">LOYVANTA</p>
          <p className="text-[11px] text-black/40">Panel de marca</p>
        </div>

        <nav className="mt-10 space-y-1">
          {navItems.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold uppercase tracking-wide transition ${
                  active ? "bg-mp-surface text-black" : "text-black/40 hover:text-black"
                }`}
                style={{ fontSize: 12 }}
              >
                <span className="text-base">{item.icon}</span>
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="mt-auto space-y-4 pt-10">
          <button onClick={logout} className="flex items-center gap-2 text-sm font-semibold text-black/40 hover:text-black">
            ↪ Cerrar sesión
          </button>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="flex items-center justify-between gap-4 border-b border-black/5 bg-white px-4 py-5 md:px-8">
          <p className="text-base font-bold tracking-wide md:text-lg">
            PANEL DEL LOCATARIO
            <PlazaName tokenKey={RETAILER_TOKEN_KEY} className="ml-3 text-sm font-semibold tracking-normal text-black/60" />
          </p>
          <div className="flex items-center gap-3 text-black/50 md:gap-5">
            <span>🔔</span>
            <span>⚙️</span>
            <Link href="/comercio/dashboard/soporte" className="hidden text-sm font-semibold hover:text-black sm:inline">Ayuda</Link>
            <button
              onClick={logout}
              title="Cerrar sesión"
              aria-label="Cerrar sesión (RT)"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-black text-xs font-bold text-white"
            >
              RT
            </button>
          </div>
        </header>

        <nav className="flex gap-1 overflow-x-auto border-b border-black/5 bg-white px-4 py-2 md:hidden">
          {navItems.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition uppercase tracking-wide ${
                  active ? "bg-mp-surface text-black" : "text-black/40 hover:text-black"
                }`}
              >
                <span>{item.icon}</span>
                {item.label}
              </Link>
            );
          })}
        </nav>

        <main>{children}</main>
      </div>
    </div>
  );
}
