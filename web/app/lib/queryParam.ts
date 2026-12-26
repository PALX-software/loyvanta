import { useSyncExternalStore } from "react";

function subscribe() {
  return () => {};
}

/** Valor de `?name=`, vacío si no viene, o null mientras carga la página (la exportación estática no admite rutas dinámicas). */
export function useQueryParam(name: string) {
  return useSyncExternalStore(subscribe, () => new URLSearchParams(window.location.search).get(name) ?? "", () => null);
}
