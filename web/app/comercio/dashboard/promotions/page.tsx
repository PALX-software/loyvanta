"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Dirección anterior de esta sección: lleva a Campañas. */
export default function PromotionsRedirect() {
  const router = useRouter();
  useEffect(() => router.replace("/comercio/dashboard/campanas"), [router]);
  return null;
}
