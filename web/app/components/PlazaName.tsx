"use client";

import { useSessionPlaza } from "../lib/plaza";

/** Nombre de la plaza de la sesión, en el encabezado del portal. */
export default function PlazaName({ tokenKey, className = "" }: { tokenKey: string; className?: string }) {
  const plaza = useSessionPlaza(tokenKey);
  if (!plaza) return null;
  return (
    <span data-testid="plaza-name" className={className} title={plaza.city ?? undefined}>
      {plaza.name}
    </span>
  );
}
