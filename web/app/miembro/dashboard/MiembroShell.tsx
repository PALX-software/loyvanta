"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch, clearToken, getToken, MEMBER_TOKEN_KEY } from "../../lib/api";
import { tierLabels } from "../../lib/theme";

const navItems = [
  { href: "/miembro/dashboard", icon: "🏠", label: "Inicio" },
  { href: "/miembro/dashboard/directorio", icon: "🏬", label: "Directorio" },
  { href: "/miembro/dashboard/billetera", icon: "💳", label: "Billetera" },
  { href: "/miembro/dashboard/campanas", icon: "🏷️", label: "Campañas" },
  { href: "/miembro/dashboard/elite", icon: "★", label: "Loyvanta Elite" },
];

interface MiniProfile {
  name: string;
  tier: string;
}

export default function MiembroShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [profile, setProfile] = useState<MiniProfile | null>(null);

  useEffect(() => {
    if (!getToken(MEMBER_TOKEN_KEY)) {
      router.replace("/miembro");
      return;
    }
    apiFetch<MiniProfile>("/wallet", MEMBER_TOKEN_KEY).then(setProfile);
  }, [router]);

  function logout() {
    clearToken(MEMBER_TOKEN_KEY);
    router.replace("/miembro");
  }

  return (
    <div className="flex min-h-screen bg-mp-surface">
      <aside className="flex w-64 shrink-0 flex-col border-r border-black/5 bg-white px-6 py-8">
        <div>
          <p className="text-xl font-black tracking-tight text-mp-navy">Loyvanta</p>
          <p className="text-[10px] font-semibold tracking-wide text-mp-navy/40">GESTIÓN PREMIUM</p>
        </div>

        <nav className="mt-10 space-y-1">
          {navItems.map((item) => {
            const active = pathname === item.href;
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
          <button onClick={logout} className="w-full text-left text-sm font-semibold text-mp-navy/40 hover:text-mp-navy">
            ⚙️ Ajustes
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

      <div className="flex-1">
        <header className="flex items-center justify-between border-b border-black/5 bg-white px-8 py-4">
          <p className="text-xs font-bold tracking-wide text-mp-navy/50">
            Dashboard Administrativo <span className="mx-2 text-black/20">|</span>{" "}
            <span className="font-semibold text-mp-navy">
              Bienvenido, {profile ? `Miembro ${tierLabels[profile.tier]?.replace("Nivel ", "") ?? profile.tier}` : "..."}
            </span>
          </p>
          <div className="flex items-center gap-5">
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

        <main>{children}</main>
      </div>
    </div>
  );
}
