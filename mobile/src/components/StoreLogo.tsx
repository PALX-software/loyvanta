import React, { useState } from "react";
import { Image } from "react-native";
import { API_URL } from "../api/client";
import { colors, radius } from "../theme";
import { Initial } from "./ui";

/** Logotipo del local, o su inicial si no tiene uno o no se pudo cargar. Es decorativo: el nombre va al lado. */
export function StoreLogo({ name, logoUrl, size = 44 }: { name: string; logoUrl: string | null; size?: number }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!logoUrl || failed === logoUrl) return <Initial name={name} size={size} />;
  return (
    <Image
      source={{ uri: `${API_URL}${logoUrl}` }}
      onError={() => setFailed(logoUrl)}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, borderRadius: radius.full, backgroundColor: colors.surfaceContainerLow }}
    />
  );
}
