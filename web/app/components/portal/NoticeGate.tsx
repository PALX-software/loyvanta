"use client";

import { useMemberNotice } from "../../lib/memberNotice";
import { textLink } from "./styles";

/** Muestra `children` solo si el aviso de privacidad para socios está publicado; si no, `closed`. Con `exact`, solo si además es el de esta web. */
export default function NoticeGate({ closed, exact = false, children }: { closed: string; exact?: boolean; children: React.ReactNode }) {
  const { state, retry } = useMemberNotice();
  if (state === "open" || (state === "changed" && !exact)) return children;
  if (state === "loading") return <p role="status" className="text-body-md text-lv-on-surface-variant">Cargando…</p>;
  if (state === "closed" || state === "changed") return <p role="status" className="text-body-lg text-lv-on-surface-variant">{closed}</p>;
  return (
    <p role="alert" className="text-body-md text-lv-error">
      No pudimos cargar esta página. <button type="button" onClick={retry} className={`${textLink} underline`}>Reintentar</button>
    </p>
  );
}
