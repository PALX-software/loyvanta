"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { KeyIcon, LogoutIcon, StorefrontIcon } from "../components/portal/icons";
import { amberPill, errorPill, field, fieldLabel, focusRing, greenPill, outlineButton, primaryButton } from "../components/portal/styles";
import { clearSession, useRoleSession } from "../lib/session";

export function Field({ id, label, value, onChange, type = "text", autoComplete, inputMode, required, autoFocus, maxLength, hint, mono, errorId }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  autoComplete?: string;
  inputMode?: "numeric" | "text";
  required?: boolean;
  autoFocus?: boolean;
  maxLength?: number;
  /** Ayuda breve debajo del campo. */
  hint?: string;
  /** Códigos e identificadores: letra de ancho fijo. */
  mono?: boolean;
  /** Id del mensaje de error (FormError) cuando se refiere a este campo: lo marca como inválido. */
  errorId?: string;
}) {
  const hintId = hint ? `${id}-ayuda` : undefined;
  return (
    <div>
      <label htmlFor={id} className={fieldLabel}>{label}</label>
      <input
        id={id}
        type={type}
        value={value}
        required={required}
        autoComplete={autoComplete}
        inputMode={inputMode}
        autoFocus={autoFocus}
        maxLength={maxLength}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={[hintId, errorId].filter(Boolean).join(" ") || undefined}
        onChange={(e) => onChange(e.target.value)}
        className={`${field} ${mono ? "font-mono" : ""}`}
      />
      {hint && <p id={hintId} className="mt-1 text-body-sm text-lv-on-surface-variant">{hint}</p>}
    </div>
  );
}

/** Mensaje de error de un formulario del portal; los campos inválidos lo enlazan con aria-describedby. */
export function FormError({ id, message, className = "" }: { id: string; message: string | null; className?: string }) {
  if (!message) return null;
  return <p id={id} role="alert" className={`text-body-md text-lv-error ${className}`}>{message}</p>;
}

/**
 * Contraseña temporal recién creada o restablecida. La API no la guarda en claro ni la vuelve a
 * mostrar. La tarjeta no es una región viva: la vista anuncia aparte («Contraseña temporal de X
 * lista para entregar»), sin la contraseña, para que el lector de pantalla no la lea en voz
 * alta; se puede recorrer con el cursor o copiar con el botón.
 */
export function TemporaryPassword({ id, who, email, password, onClose }: {
  id: string;
  who: string;
  email: string;
  password: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const titleId = `temporary-password-title-${id}`;
  return (
    <section aria-labelledby={titleId} data-testid="temporary-password-card" className="rounded-lv-lg border border-lv-outline-variant bg-lv-secondary-container p-6 text-lv-on-secondary-container">
      <p id={titleId} className="flex items-start gap-2 font-display text-headline-sm">
        <KeyIcon className="mt-1 h-5 w-5 shrink-0" />
        <span className="min-w-0 wrap-anywhere">Contraseña temporal de {who} lista para entregar</span>
      </p>
      <p className="mt-1 text-body-md wrap-anywhere">
        Correo: {email}
      </p>
      <p className="mt-3 rounded-lv-md bg-lv-surface-container-lowest px-4 py-3">
        <span className="sr-only">Contraseña temporal: </span>
        <span data-testid="temporary-password" className="select-all break-all font-mono text-title-md text-lv-on-surface">
          {password}
        </span>
      </p>
      <p className="mt-3 text-body-md">
        Cópiala ahora: no se volverá a mostrar. Entrégala por un medio seguro; al entrar se le pedirá cambiarla.
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => navigator.clipboard?.writeText(password).then(() => setCopied(true), () => {})}
          className={primaryButton}
        >
          {copied ? "Copiada" : "Copiar"}
        </button>
        <button type="button" onClick={onClose} className={outlineButton}>
          Ya la entregué
        </button>
      </div>
    </section>
  );
}

/** Anillo de foco claro sobre la cabecera verde. */
const onPrimaryFocus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lv-on-primary";

/** Cabecera verde de la plataforma; con sesión, el logotipo lleva a las plazas y se puede salir. */
function PlatformHeader({ session = false }: { session?: boolean }) {
  const brand = (
    <>
      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lv-md bg-lv-primary-container text-lv-on-primary-container">
        <StorefrontIcon className="h-5 w-5" />
      </span>
      <span className="font-display text-title-lg">Loyvanta</span>
      <span className="rounded-lv-full bg-lv-primary-container px-3 py-1 text-label-md text-lv-on-primary-container">Plataforma</span>
    </>
  );
  return (
    <header className="flex min-h-16 items-center justify-between gap-3 bg-lv-primary px-4 py-2 text-lv-on-primary sm:px-8">
      {session ? (
        <Link href="/superadmin/plazas" className={`flex min-h-11 items-center gap-2 rounded-lv-md ${onPrimaryFocus}`}>{brand}</Link>
      ) : (
        <p className="flex min-h-11 items-center gap-2">{brand}</p>
      )}
      {session && (
        <button
          type="button"
          onClick={() => clearSession("superadmin")}
          className={`inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lv-md px-2 text-label-lg hover:bg-lv-primary-container ${onPrimaryFocus}`}
        >
          <LogoutIcon className="h-5 w-5" />
          <span className="max-sm:sr-only">Cerrar sesión</span>
        </button>
      )}
    </header>
  );
}

/** Marco de las pantallas de acceso de la plataforma. */
export function PlatformAuth({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-lv-background text-lv-on-surface">
      <PlatformHeader />
      <main className="flex flex-1 items-start justify-center px-4 py-8 sm:items-center">{children}</main>
    </div>
  );
}

const SECTIONS = [
  { href: "/superadmin/plazas", label: "Plazas" },
  { href: "/superadmin/facturacion", label: "Facturación" },
];

function PlatformNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Secciones de la plataforma" className="border-b border-lv-outline-variant bg-lv-surface-container-lowest">
      <ul className="mx-auto flex w-full max-w-5xl gap-2 px-4 sm:px-8">
        {SECTIONS.map(({ href, label }) => {
          const current = pathname.startsWith(href);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={current ? "page" : undefined}
                className={`inline-flex min-h-12 items-center border-b-2 px-3 text-label-lg ${focusRing} ${current ? "border-lv-primary text-lv-primary" : "border-transparent text-lv-on-surface-variant hover:text-lv-on-surface"}`}
              >
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Marco del portal de la plataforma; se desmonta si la sesión se cierra o vence. */
export function SuperAdminShell({ children }: { children: React.ReactNode }) {
  const active = useRoleSession("superadmin");
  if (!active) return null;
  return (
    <div className="min-h-screen bg-lv-background text-lv-on-surface">
      <PlatformHeader session />
      <PlatformNav />
      <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-8 sm:py-8">{children}</main>
    </div>
  );
}

export const PLAZA_STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Activa",
  DRAFT: "En preparación",
  SUSPENDED: "Suspendida",
};

export function StatusBadge({ status }: { status: string }) {
  const pill = status === "ACTIVE" ? greenPill : status === "SUSPENDED" ? errorPill : amberPill;
  return <span className={`shrink-0 ${pill}`}>{PLAZA_STATUS_LABELS[status] ?? status}</span>;
}

/** «1 socio», «4,820 socios». */
export function count(n: number, one: string, many: string) {
  return `${n.toLocaleString("es-MX")} ${n === 1 ? one : many}`;
}
