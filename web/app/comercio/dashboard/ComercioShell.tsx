"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { clearToken, getToken, RETAILER_TOKEN_KEY } from "../../lib/api";

const navItems = [
  { href: "/comercio/dashboard", icon: "📊", label: "Analytics" },
  { href: "/comercio/dashboard/compras", icon: "🧾", label: "Registrar compra" },
  { href: "/comercio/dashboard/promotions", icon: "📣", label: "Promotions" },
  { href: "/comercio/dashboard/perfil", icon: "🏬", label: "Brand Profile" },
  { href: "/comercio/dashboard/soporte", icon: "🎧", label: "Support" },
];

export default function ComercioShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!getToken(RETAILER_TOKEN_KEY)) router.replace("/comercio");
  }, [router]);

  function logout() {
    clearToken(RETAILER_TOKEN_KEY);
    router.replace("/comercio");
  }

  return (
    <div className="flex min-h-screen bg-mp-surface text-black">
      <aside className="flex w-64 shrink-0 flex-col border-r border-black/5 bg-white px-6 py-8">
        <div>
          <p className="text-xl font-black tracking-tight">ELEVVA</p>
          <p className="text-[11px] text-black/40">Brand Dashboard</p>
        </div>

        <nav className="mt-10 space-y-1">
          {navItems.map((item) => {
            const active = pathname === item.href;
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
          <button className="w-full rounded-lg bg-black py-3 text-xs font-bold tracking-wide text-white transition hover:bg-black/80">
            UPGRADE PLAN
          </button>
          <button onClick={logout} className="flex items-center gap-2 text-sm font-semibold text-black/40 hover:text-black">
            ↪ Logout
          </button>
        </div>
      </aside>

      <div className="flex-1">
        <header className="flex items-center justify-between border-b border-black/5 bg-white px-8 py-5">
          <p className="text-lg font-bold tracking-wide">PARTNER DASHBOARD</p>
          <div className="flex items-center gap-5 text-black/50">
            <span>🔔</span>
            <span>⚙️</span>
            <span className="text-sm font-semibold">Help</span>
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black text-xs font-bold text-white">
              RT
            </span>
          </div>
        </header>

        <main>{children}</main>
      </div>
    </div>
  );
}
