"use client";

import { createContext, useContext } from "react";
import { pageTitle } from "../../components/portal/styles";

/** Comercio y plaza de la sesión; los carga el portal una sola vez. */
export const StoreContext = createContext<{ store: string | null; plaza: string | null }>({ store: null, plaza: null });

export default function PageHeader({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  const { store, plaza } = useContext(StoreContext);
  return (
    <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
      <div className="flex flex-col gap-1">
        <h1 className={pageTitle}>{title}</h1>
        <p className="min-h-6 text-body-lg text-lv-on-surface-variant">
          {store}
          {store && plaza && " · "}
          {plaza && <span data-testid="plaza-name">{plaza}</span>}
        </p>
        {description && <p className="text-body-md text-lv-on-surface-variant">{description}</p>}
      </div>
      {action}
    </div>
  );
}
