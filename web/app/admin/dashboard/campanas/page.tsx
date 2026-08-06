"use client";

import { useEffect, useState } from "react";
import { ADMIN_TOKEN_KEY, apiFetch } from "../../../lib/api";

interface Promotion {
  id: string;
  title: string;
  description: string;
  store: string;
  pointsCost: number;
  active: boolean;
  expiresAt: string;
  redemptions: number;
}

export default function CampanasPage() {
  const [promotions, setPromotions] = useState<Promotion[] | null>(null);

  useEffect(() => {
    apiFetch<Promotion[]>("/admin/promotions", ADMIN_TOKEN_KEY).then(setPromotions);
  }, []);

  return (
    <div className="mx-auto max-w-6xl px-8 py-10">
      <h1 className="text-2xl font-bold text-mp-navy">Campañas de Lealtad</h1>
      <p className="mt-2 text-sm text-mp-navy/60">
        Promociones activas creadas por los locatarios en todo el ecosistema.
      </p>

      <div className="mt-8 rounded-2xl bg-white p-6 shadow-sm">
        {!promotions ? (
          <p className="text-sm text-mp-navy/50">Cargando...</p>
        ) : promotions.length === 0 ? (
          <p className="text-sm text-mp-navy/50">Aún no hay campañas registradas por locatarios.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs font-semibold text-mp-navy/40">
                <th className="pb-2">Campaña</th>
                <th className="pb-2">Locatario</th>
                <th className="pb-2">Puntos</th>
                <th className="pb-2">Canjes</th>
                <th className="pb-2">Vigencia</th>
                <th className="pb-2">Estatus</th>
              </tr>
            </thead>
            <tbody>
              {promotions.map((p) => (
                <tr key={p.id} className="border-t border-black/5">
                  <td className="py-2.5">
                    <p className="font-medium text-mp-navy">{p.title}</p>
                    <p className="text-xs text-mp-navy/50">{p.description}</p>
                  </td>
                  <td className="py-2.5 text-mp-navy/70">{p.store}</td>
                  <td className="py-2.5 text-mp-navy/70">{p.pointsCost}</td>
                  <td className="py-2.5 text-mp-navy/70">{p.redemptions}</td>
                  <td className="py-2.5 text-mp-navy/70">
                    {new Date(p.expiresAt).toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric" })}
                  </td>
                  <td className="py-2.5">
                    <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${p.active ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"}`}>
                      {p.active ? "Activa" : "Pausada"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
