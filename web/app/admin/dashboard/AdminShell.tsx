"use client";

import { BellIcon, BuildingIcon, ChartIcon, ChatIcon, GiftIcon, MedalIcon, ReportIcon, StorefrontIcon, TagIcon } from "../../components/portal/icons";
import { PortalContext } from "../../components/portal/PageHeader";
import SideShell from "../../components/portal/SideShell";
import { useSessionPlaza } from "../../lib/plaza";
import { ADMIN_TOKEN_KEY, clearSession, useRoleSession } from "../../lib/session";

const navItems = [
  { href: "/admin/dashboard", icon: ChartIcon, label: "Analíticas" },
  { href: "/admin/dashboard/locatarios", icon: StorefrontIcon, label: "Locatarios" },
  { href: "/admin/dashboard/recompensas", icon: GiftIcon, label: "Recompensas" },
  { href: "/admin/dashboard/campanas", icon: TagIcon, label: "Campañas" },
  { href: "/admin/dashboard/reportes", icon: ReportIcon, label: "Reportes" },
  { href: "/admin/dashboard/alertas", icon: BellIcon, label: "Alertas" },
  { href: "/admin/dashboard/asistente", icon: ChatIcon, label: "Asistente" },
  { href: "/admin/plaza", icon: BuildingIcon, label: "Perfil de la plaza" },
  { href: "/admin/dashboard/elite", icon: MedalIcon, label: "Loyvanta Elite" },
];

export default function AdminShell({ children }: { children: React.ReactNode }) {
  // Desmonta la vista si la sesión se cierra, vence o cambia en esta u otra pestaña.
  const active = useRoleSession("admin");
  if (!active) return null;
  return <AdminDashboard>{children}</AdminDashboard>;
}

function AdminDashboard({ children }: { children: React.ReactNode }) {
  const plaza = useSessionPlaza(ADMIN_TOKEN_KEY);
  return (
    <SideShell root="/admin/dashboard" name="Administración de la plaza" navItems={navItems} onLogout={() => clearSession("admin")}>
      <PortalContext.Provider value={{ plaza: plaza?.name ?? null }}>{children}</PortalContext.Provider>
    </SideShell>
  );
}
