"use client";

import { createContext, useContext } from "react";
import { pageTitle } from "./styles";

/** Comercio (solo en su panel) y plaza de la sesión; los carga cada portal una sola vez. */
export const PortalContext = createContext<{ store?: string | null; plaza: string | null }>({ plaza: null });

export default function PageHeader({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  const { store, plaza } = useContext(PortalContext);
  return (
    <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
      <div className="flex flex-col gap-1">
        <h1 className={pageTitle}>{title}</h1>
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
