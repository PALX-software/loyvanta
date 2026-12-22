"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { tierLabels } from "../../lib/theme";
import { clearMemberSession, readMemberSession, subscribeToSession, useMemberResource, WalletContext, type WalletData } from "./memberData";

const navItems = [
  { href: "/miembro/dashboard", icon: "🏠", label: "Inicio" },
  { href: "/miembro/dashboard/directorio", icon: "🏬", label: "Directorio" },
  { href: "/miembro/dashboard/billetera", icon: "💳", label: "Billetera" },
  { href: "/miembro/dashboard/campanas", icon: "🏷️", label: "Campañas" },
  { href: "/miembro/dashboard/asistente", icon: "✦", label: "Asistente" },
  { href: "/miembro/dashboard/elite", icon: "★", label: "Loyvanta Elite" },
];

function isActive(pathname: string, href: string, root = "/miembro/dashboard") {
  return pathname === href || (href !== root && pathname.startsWith(`${href}/`));
}

export default function MiembroShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [initialSession] = useState(readMemberSession);
  const session = useSyncExternalStore<string | null | undefined>(subscribeToSession, readMemberSession, () => undefined);
  const active = !!session && session === initialSession;

  useEffect(() => {
    if (session !== undefined && !active) router.replace("/miembro");
  }, [session, active, router]);

  // Desmonta también los diálogos y el historial al cambiar la cuenta en otra pestaña.
  if (!active) return null;
  return <MemberDashboard>{children}</MemberDashboard>;
}

function MemberDashboard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const wallet = useMemberResource<WalletData>("/wallet", pathname);
  const profile = wallet.data;

  return (
    <div className="flex min-h-screen bg-mp-surface">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-black/5 bg-white px-6 py-8 md:flex">
        <div>
          <p className="text-xl font-black tracking-tight text-mp-navy">Loyvanta</p>
          <p className="text-[10px] font-semibold tracking-wide text-mp-navy/40">GESTIÓN PREMIUM</p>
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

        <div className="mt-auto space-y-3 pt-10">
          <button onClick={clearMemberSession} className="w-full text-left text-sm font-semibold text-mp-navy/40 hover:text-mp-navy">
            Cerrar sesión
          </button>
          {profile && (
            <div className="flex items-center gap-2.5 rounded-lg bg-mp-surface p-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-mp-navy text-[11px] font-bold text-mp-gold">
                {profile.name.charAt(0)}
              </span>
              <div>
                <p className="text-xs font-bold text-mp-navy">{profile.name}</p>
                <p className="text-[10px] font-semibold text-mp-gold-dark">{tierLabels[profile.tier]?.replace("Nivel ", "") ?? profile.tier}</p>
              </div>
            </div>
          )}
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="flex items-center justify-between gap-4 border-b border-black/5 bg-white px-4 py-4 md:px-8">
          <p className="text-xs font-bold tracking-wide text-mp-navy/50">
            Portal de miembro <span className="mx-2 hidden text-black/20 sm:inline">|</span>{" "}
            <span className="hidden font-semibold text-mp-navy sm:inline">
              Bienvenido, {profile ? `Miembro ${tierLabels[profile.tier]?.replace("Nivel ", "") ?? profile.tier}` : "..."}
            </span>
          </p>
          <div className="flex items-center gap-3 md:gap-5">
            <span className="text-mp-navy/40">🔍</span>
            <span className="text-mp-navy/40">🔔</span>
            <Link
              href="/miembro/dashboard/perfil"
              className="rounded-lg border border-black/10 px-4 py-2 text-xs font-bold tracking-wide text-mp-navy hover:bg-black/5"
            >
              PERFIL
            </Link>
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

        <main><WalletContext.Provider value={wallet}>{children}</WalletContext.Provider></main>
      </div>
    </div>
  );
}
