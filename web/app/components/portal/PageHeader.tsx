"use client";

import Link from "next/link";
import { createContext, useContext } from "react";
import { ArrowLeftIcon } from "./icons";
import { pageTitle, textLink } from "./styles";

/** Comercio (solo en su panel) y plaza de la sesión; los carga cada portal una sola vez. */
export const PortalContext = createContext<{ store?: string | null; plaza: string | null }>({ plaza: null });

export default function PageHeader({ title, badge, back, description, action }: {
  title: string;
  /** Estado, junto al título. */
  badge?: React.ReactNode;
  /** Página de la que depende esta. */
  back?: { href: string; label: string };
  description?: string;
  action?: React.ReactNode;
}) {
  const { store, plaza } = useContext(PortalContext);
  return (
    <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-col gap-1">
        {back && <Link href={back.href} className={`self-start gap-2 ${textLink}`}><ArrowLeftIcon className="h-4 w-4 shrink-0" />{back.label}</Link>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h1 className={`wrap-anywhere ${pageTitle}`}>{title}</h1>
          {badge}
        </div>
        <p className="min-h-6 text-body-lg text-lv-on-surface-variant">
          {store}
          {store && plaza && " · "}
          {plaza && <span data-testid="plaza-name">{plaza}</span>}
        </p>
        {description && <p className="max-w-2xl text-body-md text-lv-on-surface-variant">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
