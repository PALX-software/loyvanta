"use client";

import { useEffect, useRef } from "react";

/** En pantallas angostas la navegación se desliza: deja la sección actual a la vista. */
export function useNavScroll(pathname: string) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = ref.current;
    const current = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav && current) nav.scrollLeft = current.offsetLeft - nav.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2;
  }, [pathname]);
  return ref;
}
