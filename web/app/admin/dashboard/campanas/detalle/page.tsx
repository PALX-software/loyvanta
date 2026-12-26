"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { DataList, Notice, Stat, StatusPill } from "../../../../components/portal/campaigns";
import PageHeader from "../../../../components/portal/PageHeader";
import { card, dangerButton, insetCard, outlineButton, page, sectionTitle, tableHead } from "../../../../components/portal/styles";
import { ADMIN_TOKEN_KEY, apiFetch, errorText } from "../../../../lib/api";
import { dateRange, longDay, number, plural, shortDate, type PlazaCampaign, type PromotionStatus } from "../../../../lib/campaigns";
import { useQueryParam } from "../../../../lib/queryParam";
import { LoadingState, useApiResource } from "../../../../lib/resource";

const LIST = "/admin/dashboard/campanas";
const back = { href: LIST, label: "Campañas" };

interface Detail extends PlazaCampaign {
  endedAt: string | null;
  remindable: number;
  stores: {
    id: string;
    name: string;
    category: string;
    answer: "INVITED" | "JOINED" | "DECLINED";
    promotion: { title: string; pointsCost: number; status: PromotionStatus } | null;
    obtained: number;
    used: number;
  }[];
}

export default function CampaignDetailPage() {
  const id = useQueryParam("id");
  if (!id) {
    return (
      <div className={page}>
        <PageHeader title="Campaña" back={back} />
        {id === "" && <p className="text-body-md text-lv-on-surface-variant">Elige una campaña en la lista.</p>}
      </div>
    );
  }
  return <CampaignDetail key={id} id={id} />;
}

function CampaignDetail({ id }: { id: string }) {
  const resource = useApiResource<Detail>("admin", `/admin/campaigns/${encodeURIComponent(id)}`);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const notice = useRef<HTMLDivElement>(null);
  const c = resource.last;

  if (!c) {
    return (
      <div className={page}>
        <PageHeader title="Campaña" back={back} />
        {resource.error?.status === 404
          ? <p className="text-body-md text-lv-on-surface-variant">No encontramos esa campaña.</p>
          : <LoadingState resource={resource} label="la campaña" />}
      </div>
    );
  }

  async function run<T>(path: string, message: (result: T) => string) {
    setError(null);
    setDone(null);
    setSaving(true);
    try {
      setDone(message(await apiFetch<T>(`/admin/campaigns/${id}/${path}`, ADMIN_TOKEN_KEY, { method: "POST" })));
      setConfirming(false);
    } catch (err) {
      setError(errorText(err));
    }
    setSaving(false);
    // El botón pudo desaparecer: el foco va al aviso.
    notice.current?.focus();
    resource.reload();
  }

  function confirm(show: boolean) {
    flushSync(() => setConfirming(show));
    document.getElementById(show ? "confirmar-terminar" : "terminar")?.focus();
  }

  const open = c.status === "SCHEDULED" || c.status === "ACTIVE";
  const joined = c.stores.filter((s) => s.answer === "JOINED").sort((a, b) => b.obtained - a.obtained);
  const names = (answer: "INVITED" | "DECLINED") => c.stores.filter((s) => s.answer === answer).map((s) => s.name).join(", ");

  return (
    <div className={page}>
      <PageHeader
        title={c.name}
        badge={<StatusPill status={c.status} />}
        back={back}
        description={`${dateRange(c.startsAt, c.endsAt)}${c.endedAt ? ` · Terminada el ${shortDate(c.endedAt)}` : ""}`}
        action={open && (
          <div className="flex flex-wrap gap-3">
            <Link href={`${LIST}/nueva?id=${c.id}`} className={outlineButton}>Editar o invitar</Link>
            {!confirming && <button id="terminar" type="button" onClick={() => confirm(true)} className={outlineButton}>Terminar campaña</button>}
          </div>
        )}
      />

      <Notice ref={notice} error={error} done={done} />
      {resource.failed && <LoadingState resource={resource} label="la campaña actualizada" />}

      {confirming && open && (
        <section aria-label="Confirmar que termina" className={`flex flex-col gap-4 p-6 ${insetCard}`}>
          <p className="text-body-md text-lv-on-surface">
            Dejará de mostrarse a los socios y no se puede reabrir. Las promociones de los locales siguen por su cuenta y los cupones ya entregados se pueden usar.
          </p>
          <div className="flex flex-wrap gap-3">
            <button id="confirmar-terminar" type="button" disabled={saving} onClick={() => run("end", () => "La campaña terminó.")} className={dangerButton}>{saving ? "Terminando…" : "Sí, terminar"}</button>
            <button type="button" disabled={saving} onClick={() => confirm(false)} className={outlineButton}>Cancelar</button>
          </div>
        </section>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Cupones obtenidos" value={number(c.obtained)} detail={`En ${plural(c.joined, "local", "locales")}`} />
        <Stat label="Usados en caja" value={number(c.used)} detail={`De ${plural(c.obtained, "obtenido", "obtenidos")}`} share={c.used} of={c.obtained} />
        <Stat label="Puntos canjeados" value={number(c.points)} detail="Durante la campaña" />
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section aria-labelledby="resultados" className="flex min-w-0 flex-col gap-4">
          <h2 id="resultados" className={sectionTitle}>Resultados por local</h2>
          {joined.length === 0 ? (
            <p className={`p-6 text-body-md text-lv-on-surface-variant ${card}`}>{open ? "Aún no se suma ningún local." : "Ningún local participó."}</p>
          ) : (
            <div className={`overflow-hidden ${card}`}>
              <table className="w-full text-left">
                <thead className={tableHead}>
                  <tr>
                    <th scope="col" className="px-4 py-3 sm:px-6">Local</th>
                    <th scope="col" className="px-4 py-3 text-right">Obtenidos</th>
                    <th scope="col" className="px-4 py-3 text-right sm:px-6">Usados</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-lv-outline-variant">
                  {joined.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-4 sm:px-6">
                        <p className="text-title-sm text-lv-on-surface wrap-anywhere">{s.name}</p>
                        {s.promotion && (
                          <p className="text-body-md text-lv-on-surface-variant wrap-anywhere">
                            {s.promotion.title} · {number(s.promotion.pointsCost)} pts
                            {s.promotion.status === "PAUSED" && " · Pausada"}
                            {s.promotion.status === "SOLD_OUT" && " · Agotada"}
                            {s.promotion.status === "ENDED" && open && " · Terminada"}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-4 text-right font-mono text-mono-md">{number(s.obtained)}</td>
                      <td className="px-4 py-4 text-right font-mono text-mono-md sm:px-6">{number(s.used)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section aria-labelledby="invitaciones" className={`flex flex-col gap-4 p-6 ${card}`}>
          <h2 id="invitaciones" className={sectionTitle}>Invitaciones</h2>
          <DataList rows={[["Participan", number(c.joined)], ["Por responder", number(c.pending)], ["No participan", number(c.declined)]]} />
          {c.pending > 0 && <p className="text-body-md text-lv-on-surface-variant wrap-anywhere"><span className="text-lv-on-surface">Por responder:</span> {names("INVITED")}</p>}
          {c.declined > 0 && <p className="text-body-md text-lv-on-surface-variant wrap-anywhere"><span className="text-lv-on-surface">No participan:</span> {names("DECLINED")}</p>}
          {open && c.pending > 0 && (
            <>
              <button
                type="button"
                disabled={saving || c.remindable === 0}
                onClick={() => run<{ reminded: number }>("remind", (r) => (r.reminded ? `Recordatorio enviado a ${plural(r.reminded, "local", "locales")}.` : "Ya les recordaste hoy."))}
                className={outlineButton}
              >
                {c.remindable > 0 ? `Recordar a ${plural(c.remindable, "local", "locales")}` : "Recordatorio enviado"}
              </button>
              <p className="text-body-md text-lv-on-surface-variant">Aparece en su portal, una vez al día como máximo. Pueden sumarse hasta el {longDay(c.endsAt)}.</p>
            </>
          )}
          <div className="border-t border-lv-outline-variant pt-4">
            <h3 className="text-label-lg text-lv-on-surface">Qué pediste</h3>
            <p className="mt-1 whitespace-pre-line text-body-md text-lv-on-surface-variant wrap-anywhere">{c.request}</p>
          </div>
        </section>
      </div>
    </div>
  );
}
