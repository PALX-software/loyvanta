// Generado por design/build-tokens.mjs — NO editar a mano. Edita design/tokens.json y ejecuta `node design/build-tokens.mjs`.

export const color = {
  primary: "#0F172A",
  primaryDark: "#0A0F1C",
  primaryLight: "#1E293B",
  secondary: "#EAB308",
  secondaryDark: "#B45309",
  tertiary: "#2F5DFF",
  background: "#F5F6FA",
  surface: "#FFFFFF",
  border: "#E5E7EB",
  textPrimary: "#0F172A",
  textSecondary: "#64748B",
  textMuted: "#94A3B8",
  textOnPrimary: "#F8FAFC",
  success: "#16A34A",
  danger: "#DC2626",
  gold: "#EAB308",
  silver: "#94A3B8",
  platinum: "#7C3AED",
};

export const tier = {
  SILVER: { color: "#94A3B8", label: "Nivel Silver" },
  GOLD: { color: "#EAB308", label: "Nivel Gold" },
  PLATINUM: { color: "#7C3AED", label: "Nivel Platinum" },
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
};

export const radius = {
  sm: 8,
  md: 14,
  lg: 20,
  xl: 28,
  full: 999,
};

export const typography = {
  display: { fontSize: 32, fontWeight: "700" as const },
  h1: { fontSize: 24, fontWeight: "700" as const },
  h2: { fontSize: 18, fontWeight: "600" as const },
  body: { fontSize: 15, fontWeight: "400" as const },
  caption: { fontSize: 13, fontWeight: "400" as const },
  label: { fontSize: 12, fontWeight: "600" as const },
};

export const fontFamily = {
  sans: { web: "var(--font-geist-sans)", mobile: null as string | null },
  mono: { web: "var(--font-geist-mono)", mobile: null as string | null },
};
