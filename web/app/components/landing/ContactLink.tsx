"use client";

import type { ReactNode } from "react";
import { announceLeadIntent, type LeadIntent } from "./leadIntent";

// Enlace a #contacto que, además, preselecciona rol o plan en el formulario.
// Sin JavaScript sigue funcionando como un enlace normal a la sección.
export default function ContactLink({
  intent = {},
  className,
  children,
}: {
  intent?: LeadIntent;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a href="#contacto" className={className} onClick={() => announceLeadIntent(intent)}>
      {children}
    </a>
  );
}
