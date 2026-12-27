import React, { useState } from "react";
import { Image } from "react-native";
import { API_URL } from "../api/client";
import { colors, radius } from "../theme";
import { Initial } from "./ui";

/** Logotipo del local, o su inicial si no tiene uno o no se pudo cargar. Es decorativo: el nombre va al lado.
 * `load` cambia con cada carga de la lista, para volver a intentar un logotipo que falló. */
export function StoreLogo({ name, logoUrl, load, size = 44 }: { name: string; logoUrl: string | null; load: unknown; size?: number }) {
  const [failed, setFailed] = useState<{ logoUrl: string; load: unknown } | null>(null);
  if (!logoUrl || (failed?.logoUrl === logoUrl && failed.load === load)) return <Initial name={name} size={size} />;
  return (
    <Image
      source={{ uri: `${API_URL}${logoUrl}` }}
      onError={() => setFailed({ logoUrl, load })}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, borderRadius: radius.full, backgroundColor: colors.surfaceContainerLow }}
    />
  );
}
