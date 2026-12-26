"use client";

import { LogoutIcon } from "../../../components/portal/icons";
import MemberNoticeLink from "../../../components/portal/MemberNoticeLink";
import { amberPill, card, outlineButton, page, pageTitle } from "../../../components/portal/styles";
import { tierLabels } from "../../../lib/theme";
import ChangePassword from "./ChangePassword";
import CloseAccount from "./CloseAccount";
import { clearMemberSession, initials, LoadingState, memberSinceLabel, useWallet } from "../memberData";

export default function MemberProfilePage() {
  // La billetera la carga el portal y se comparte con la cabecera.
  const resource = useWallet();
  const wallet = resource.data;
  const since = memberSinceLabel(wallet?.memberSince);

  return (
    <div className={page}>
      <h1 className={pageTitle}>Mi perfil</h1>

      <div className={`flex w-full max-w-2xl flex-col gap-6 p-6 ${card}`}>
        {wallet ? (
          <>
            <div className="flex items-center gap-4">
              <span aria-hidden className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lv-full bg-lv-primary font-display text-headline-md text-lv-on-primary">
                {initials(wallet.name)}
              </span>
              <div className="flex min-w-0 flex-col items-start gap-1">
                <p className="font-display text-headline-md text-lv-on-surface">{wallet.name}</p>
                <span className={amberPill}>{tierLabels[wallet.tier] ?? wallet.tier}</span>
              </div>
            </div>

            <dl className="grid gap-4 border-y border-lv-outline-variant py-6 sm:grid-cols-3">
              <div>
                <dt className="text-body-md text-lv-on-surface-variant">Código de membresía</dt>
                <dd className="mt-1 font-mono text-title-md text-lv-primary">{wallet.memberCode}</dd>
              </div>
              <div>
                <dt className="text-body-md text-lv-on-surface-variant">Puntos</dt>
                <dd className="mt-1 text-title-md tabular-nums text-lv-on-surface">{wallet.points.toLocaleString("es-MX")} pts</dd>
              </div>
              {since && (
                <div>
                  <dt className="text-body-md text-lv-on-surface-variant">Socio desde</dt>
                  <dd className="mt-1 text-title-md text-lv-on-surface">{since}</dd>
                </div>
              )}
            </dl>
          </>
        ) : (
          <LoadingState resource={resource} label="tu perfil" />
        )}

        {/* Fuera de la carga: se puede salir aunque el servidor no responda. */}
        <button type="button" onClick={clearMemberSession} className={`gap-2 self-start ${outlineButton}`}>
          <LogoutIcon className="h-4 w-4" />
          Cerrar sesión
        </button>
      </div>

      <ChangePassword />
      <CloseAccount />
      <MemberNoticeLink />
    </div>
  );
}
