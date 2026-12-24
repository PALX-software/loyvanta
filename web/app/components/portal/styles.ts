// Clases compartidas de los portales (tokens en design/tokens.json).
import { focusRing } from "../landing/styles";

export { focusRing };

export const card = "rounded-lv-lg border border-lv-outline-variant bg-lv-surface-container-lowest";
export const insetCard = "rounded-lv-md border border-lv-outline-variant bg-lv-surface-container-low";

export const primaryButton = `inline-flex min-h-12 items-center justify-center rounded-lv-md bg-lv-primary px-5 py-3 text-label-lg text-lv-on-primary transition-colors duration-150 ease-state-change hover:bg-lv-primary-container disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`;
export const outlineButton = `inline-flex min-h-12 items-center justify-center rounded-lv-md border border-lv-outline bg-lv-surface-container-lowest px-5 py-3 text-label-lg text-lv-on-surface transition-colors duration-150 ease-state-change hover:bg-lv-surface-container-low disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`;
export const dangerButton = `inline-flex min-h-12 items-center justify-center rounded-lv-md border border-lv-error bg-lv-surface-container-lowest px-5 py-3 text-label-lg text-lv-error transition-colors duration-150 ease-state-change hover:bg-lv-error-container hover:text-lv-on-error-container disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`;
export const textLink = `inline-flex min-h-11 items-center rounded-lv-sm text-label-lg text-lv-primary underline-offset-4 hover:underline ${focusRing}`;

export const amberPill = "inline-flex items-center rounded-lv-full bg-lv-secondary-container px-3 py-1 text-label-md text-lv-on-secondary-container";

export const pageTitle = "font-display text-headline-lg-mobile text-lv-on-surface sm:text-headline-lg";
export const sectionTitle = "font-display text-headline-md text-lv-on-surface";

export const field = "mt-1 min-h-12 w-full rounded-lv-md border border-lv-outline bg-lv-surface-container-lowest px-4 py-3 text-body-lg text-lv-on-surface outline-none focus-visible:border-lv-primary focus-visible:ring-1 focus-visible:ring-lv-primary";
export const fieldLabel = "text-label-lg text-lv-on-surface";

/** Contenedor de cada página del portal. */
export const page = "mx-auto flex w-full max-w-7xl flex-col gap-8 px-4 py-6 sm:px-8 sm:py-8";

export const greenPill = "inline-flex items-center rounded-lv-full bg-lv-surface-variant px-3 py-1 text-label-md text-lv-primary";
export const outlinePill = "inline-flex items-center rounded-lv-full border border-lv-outline-variant bg-lv-surface-container-low px-3 py-1 text-label-md text-lv-on-surface-variant";
export const errorPill = "inline-flex items-center rounded-lv-full bg-lv-error-container px-3 py-1 text-label-md text-lv-on-error-container";

/** Botón de un grupo de filtros (`aria-pressed`). */
export const filterButton = (selected: boolean) =>
  `min-h-11 rounded-lv-full border px-4 text-label-lg transition-colors duration-150 ease-state-change ${focusRing} ${
    selected
      ? "border-lv-primary bg-lv-primary text-lv-on-primary"
      : "border-lv-outline-variant bg-lv-surface-container-low text-lv-on-surface-variant hover:bg-lv-surface-container"
  }`;

export const tableHead = "border-b border-lv-outline-variant bg-lv-surface-container-low text-label-md text-lv-on-surface-variant";
