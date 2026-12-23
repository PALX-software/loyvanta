"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { clearSession, useRoleSession } from "../../lib/session";

const navItems = [
  { href: "/admin/dashboard", icon: "📊", label: "Analíticas de Tráfico" },
  { href: "/admin/dashboard/locatarios", icon: "🏬", label: "Gestión de Locatarios" },
  { href: "/admin/dashboard/campanas", icon: "🏷️", label: "Campañas de Lealtad" },
  { href: "/admin/dashboard/reportes", icon: "💳", label: "Reportes Financieros" },
  { href: "/admin/dashboard/alertas", icon: "🚩", label: "Alertas" },
  { href: "/admin/dashboard/asistente", icon: "✦", label: "Asistente" },
];

function isActive(pathname: string, href: string, root = "/admin/dashboard") {
  return pathname === href || (href !== root && pathname.startsWith(`${href}/`));
}

export default function AdminShell({ children }: { children: React.ReactNode }) {
  // Desmonta la vista si la sesión se cierra, vence o cambia en esta u otra pestaña.
  const active = useRoleSession("admin");
  if (!active) return null;
  return <AdminDashboard>{children}</AdminDashboard>;
}

function AdminDashboard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  function logout() {
    clearSession("admin");
  }

  return (
    <div className="flex min-h-screen bg-mp-surface">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-black/5 bg-white px-6 py-8 md:flex">
        <div>
          <p className="text-xl font-black tracking-tight text-mp-navy">Loyvanta</p>
          <p className="text-[10px] font-semibold tracking-wide text-mp-navy/40">PANEL DE LA PLAZA</p>
        </div>

        <nav className="mt-10 space-y-1">
          {navItems.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold transition ${
                  active ? "bg-mp-surface text-mp-navy" : "text-mp-navy/50 hover:text-mp-navy"
                }`}
              >
                <span>{item.icon}</span>
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="mt-auto space-y-4 pt-10">
          <Link
            href="/admin/dashboard/locatarios/nuevo"
            className="block rounded-lg bg-mp-navy py-3 text-center text-xs font-bold tracking-wide text-white transition hover:bg-mp-navy-light"
          >
            NUEVO REPORTE
          </Link>
          <div className="space-y-1 text-sm font-semibold text-mp-navy/50">
            <p className="cursor-pointer hover:text-mp-navy">⚙️ Ajustes</p>
            <p className="cursor-pointer hover:text-mp-navy">❔ Soporte</p>
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="flex items-center justify-between gap-4 border-b border-black/5 bg-white px-4 py-4 md:px-8">
          <p className="text-xs font-bold tracking-wide text-mp-navy/50">DASHBOARD ADMINISTRATIVO</p>
          <input
            placeholder="Buscar en el ecosistema..."
            className="hidden w-80 rounded-lg border border-black/10 bg-mp-surface px-4 py-2 text-sm outline-none lg:block"
          />
          <div className="flex items-center gap-4">
            <span className="text-mp-navy/40">🔔</span>
            <div className="hidden text-right text-xs sm:block">
              <p className="font-bold text-mp-navy">Administrador</p>
              <p className="text-mp-navy/40">Admin Loyvanta</p>
            </div>
            <button
              onClick={logout}
              className="h-9 w-9 rounded-full bg-mp-navy text-xs font-bold text-white"
              title="Cerrar sesión"
              aria-label="Cerrar sesión (AE)"
            >
              AE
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
                className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                  active ? "bg-mp-surface text-mp-navy" : "text-mp-navy/50 hover:text-mp-navy"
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
