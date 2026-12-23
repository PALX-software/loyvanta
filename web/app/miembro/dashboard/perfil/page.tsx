"use client";

import { tierLabels } from "../../../lib/theme";
import { clearMemberSession, LoadingState, memberSinceLabel, useWallet } from "../memberData";

export default function MemberProfilePage() {
  // La billetera la carga el portal y se comparte con la cabecera.
  const resource = useWallet();
  const wallet = resource.data;

  if (!wallet) return <div className="p-10"><LoadingState resource={resource} label="tu perfil" /></div>;

  return (
    <div className="mx-auto max-w-xl px-8 py-10">
      <h1 className="text-2xl font-bold text-mp-navy">Mi Perfil</h1>

      <div className="mt-6 rounded-2xl bg-white p-6 shadow-sm">
        <div className="flex items-center gap-4">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-mp-navy text-lg font-bold text-mp-gold">
            {wallet.name.charAt(0)}
          </span>
          <div>
            <p className="text-lg font-bold text-mp-navy">{wallet.name}</p>
            <p className="text-xs font-semibold text-mp-gold-dark">{tierLabels[wallet.tier] ?? wallet.tier}</p>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-4 border-t border-black/5 pt-6 text-sm">
          <div>
            <p className="text-xs text-mp-navy/40">Código de membresía</p>
            <p className="mt-1 font-semibold text-mp-navy">{wallet.memberCode}</p>
          </div>
          <div>
            <p className="text-xs text-mp-navy/40">Puntos</p>
            <p className="mt-1 font-semibold text-mp-navy">{wallet.points.toLocaleString("es-MX")}</p>
          </div>
          {memberSinceLabel(wallet.memberSince) && (
            <div>
              <p className="text-xs text-mp-navy/70">Socio desde</p>
              <p className="mt-1 font-semibold text-mp-navy">{memberSinceLabel(wallet.memberSince)}</p>
            </div>
          )}
        </div>

        <button
          onClick={clearMemberSession}
          className="mt-8 w-full rounded-lg border border-red-200 py-2.5 text-sm font-bold text-red-600 hover:bg-red-50"
        >
          Cerrar sesión
        </button>
      </div>
    </div>
  );
}
