"use client";

import { ChartIcon, ChatIcon, CouponIcon, HelpIcon, MedalIcon, ReceiptIcon, StorefrontIcon, TagIcon } from "../../components/portal/icons";
import { PortalContext } from "../../components/portal/PageHeader";
import SideShell from "../../components/portal/SideShell";
import { RETAILER_TOKEN_KEY } from "../../lib/api";
import { useSessionPlaza } from "../../lib/plaza";
import { useApiResource } from "../../lib/resource";
import { clearSession, useRoleSession } from "../../lib/session";

const navItems = [
  { href: "/comercio/dashboard", icon: ChartIcon, label: "Analíticas" },
  { href: "/comercio/dashboard/compras", icon: ReceiptIcon, label: "Registrar compra" },
  { href: "/comercio/dashboard/cupones", icon: CouponIcon, label: "Validar cupón" },
  { href: "/comercio/dashboard/promotions", icon: TagIcon, label: "Promociones" },
  { href: "/comercio/dashboard/perfil", icon: StorefrontIcon, label: "Perfil de marca" },
  { href: "/comercio/dashboard/asistente", icon: ChatIcon, label: "Asistente" },
  { href: "/comercio/dashboard/elite", icon: MedalIcon, label: "Loyvanta Elite" },
  { href: "/comercio/dashboard/soporte", icon: HelpIcon, label: "Soporte" },
];

export default function ComercioShell({ children }: { children: React.ReactNode }) {
  // Desmonta la vista si la sesión se cierra, vence o cambia en esta u otra pestaña.
  const active = useRoleSession("retailer");
  if (!active) return null;
  return <ComercioDashboard>{children}</ComercioDashboard>;
}

function ComercioDashboard({ children }: { children: React.ReactNode }) {
  const plaza = useSessionPlaza(RETAILER_TOKEN_KEY);
  const store = useApiResource<{ store: { name: string } }>("retailer", "/retailer/me").data?.store.name ?? null;

  return (
    <SideShell root="/comercio/dashboard" name="Portal del locatario" navItems={navItems} onLogout={() => clearSession("retailer")}>
      <PortalContext.Provider value={{ store, plaza: plaza?.name ?? null }}>{children}</PortalContext.Provider>
    </SideShell>
  );
}
