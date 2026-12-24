"use client";

import Link from "next/link";
import { useMemberNotice } from "../../lib/memberNotice";
import { textLink } from "./styles";

/** Enlace al aviso de privacidad para socios. No aparece mientras no esté publicado. */
export default function MemberNoticeLink() {
  const { state } = useMemberNotice();
  if (state !== "open" && state !== "changed") return null;
  return <Link href="/aviso-de-privacidad/socios" className={`self-start ${textLink}`}>Aviso de privacidad para socios</Link>;
}
