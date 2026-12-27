"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { DataList, Meter, Notice, Stat, StatusPill } from "../../../../components/portal/campaigns";
import PageHeader from "../../../../components/portal/PageHeader";
import { card, dangerButton, insetCard, outlineButton, page, primaryButton, sectionTitle, textLink } from "../../../../components/portal/styles";
import TextField from "../../../../components/portal/TextField";
import { apiFetch, errorText, RETAILER_TOKEN_KEY } from "../../../../lib/api";
import { audience, dateRange, longDay, number, plural, TIER_LABEL, weekLabel, type Promotion } from "../../../../lib/campaigns";
import { useQueryParam } from "../../../../lib/queryParam";
import { LoadingState, useApiResource } from "../../../../lib/resource";

const LIST = "/comercio/dashboard/campanas";
const back = { href: LIST, label: "Campañas" };

interface Detail extends Promotion {
  campaigns: { id: string; name: string; startsAt: string; endsAt: string; endedAt: string | null }[];
  results: {
    obtained: number;
    used: number;
    toUse: number;
    pointsRedeemed: number;
    byTier: { tier: keyof typeof TIER_LABEL; obtained: number }[];
    weeks: { from: string; to: string; obtained: number }[];
  };
}

export default function PromotionDetailPage() {
  const id = useQueryParam("id");
  if (!id) {
    return (
      <div className={page}>
        <PageHeader title="Promoción" back={back} />
        {id === "" && <p className="text-body-md text-lv-on-surface-variant">Elige una promoción en Campañas.</p>}
      </div>
    );
  }
  return <PromotionDetail key={id} id={id} />;
}

function PromotionDetail({ id }: { id: string }) {
  const resource = useApiResource<Detail>("retailer", `/retailer/promotions/${encodeURIComponent(id)}`);
  const [panel, setPanel] = useState<"end" | "limit" | null>(null);
  const [limit, setLimit] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const notice = useRef<HTMLDivElement>(null);
  const p = resource.last;

  if (!p) {
    return (
      <div className={page}>
        <PageHeader title="Promoción" back={back} />
        {resource.error?.status === 404
          ? <p className="text-body-md text-lv-on-surface-variant">No encontramos esa promoción.</p>
          : <LoadingState resource={resource} label="la promoción" />}
      </div>
    );
  }

  async function run(path: string, method: string, body: object | undefined, success: string) {
    setError(null);
    setDone(null);
    setSaving(true);
    try {
      await apiFetch(`/retailer/promotions/${id}${path}`, RETAILER_TOKEN_KEY, { method, ...(body && { body: JSON.stringify(body) }) });
      setPanel(null);
      setDone(success);
    } catch (err) {
      setError(errorText(err));
    }
    setSaving(false);
    // El botón pudo desaparecer: el foco va al aviso.
    notice.current?.focus();
    resource.reload();
  }

  function openPanel(next: "end" | "limit") {
    setLimit("");
    flushSync(() => setPanel(next));
    document.getElementById(next === "end" ? "confirmar-terminar" : "nuevo-limite")?.focus();
  }

  function closePanel(button: string) {
    flushSync(() => setPanel(null));
    document.getElementById(button)?.focus();
  }

  const { results } = p;
  const live = p.status !== "ENDED" && p.status !== "DRAFT";
  const paused = p.status === "PAUSED";
  const topWeek = Math.max(...results.weeks.map((w) => w.obtained), 1);

  return (
    <div className={page}>
      <PageHeader
        title={p.title}
        badge={<StatusPill status={p.status} />}
        back={back}
        description={`${dateRange(p.startsAt, p.expiresAt)} · ${number(p.pointsCost)} pts`}
        action={live ? (
          <div className="flex flex-wrap gap-3">
            {p.claimed === 0 && <Link href={`${LIST}/nueva?id=${p.id}`} className={outlineButton}>Editar</Link>}
            {p.claimed > 0 && p.maxClaims !== null && <button id="ampliar" type="button" disabled={saving} onClick={() => openPanel("limit")} className={outlineButton}>Subir límite</button>}
            <button
              type="button"
              disabled={saving}
              onClick={() => run("", "PATCH", { active: paused }, paused ? "La promoción volvió a estar disponible." : "Pausaste la promoción: nadie más puede obtenerla hasta que la reactives.")}
              className={paused ? primaryButton : outlineButton}
            >
              {paused ? "Reactivar" : "Pausar"}
            </button>
          </div>
        ) : p.status === "DRAFT" && <Link href={`${LIST}/nueva?id=${p.id}`} className={primaryButton}>Continuar</Link>}
      />

      <Notice ref={notice} error={error} done={done} />
      {resource.failed && <LoadingState resource={resource} label="la promoción actualizada" />}

      {panel === "limit" && p.maxClaims !== null && (
        <form
          aria-label="Subir el límite de cupones"
          onSubmit={(e) => { e.preventDefault(); run("", "PATCH", { maxClaims: Number(limit) }, `El límite ahora es de ${number(Number(limit))} cupones.`); }}
          className={`flex flex-col gap-4 p-6 sm:flex-row sm:items-end ${insetCard}`}
        >
          <TextField id="nuevo-limite" label={`Nuevo límite, mayor que ${number(p.maxClaims)}`} type="number" inputMode="numeric" min={p.maxClaims + 1} max="1000000" value={limit} onChange={setLimit} required className="sm:w-72" />
          <button type="submit" disabled={saving} className={primaryButton}>{saving ? "Guardando…" : "Guardar límite"}</button>
          <button type="button" disabled={saving} onClick={() => closePanel("ampliar")} className={outlineButton}>Cancelar</button>
        </form>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Obtenidos" value={number(results.obtained)} detail={p.maxClaims === null ? "Sin límite de cupones" : `de ${number(p.maxClaims)} cupones`} share={results.obtained} of={p.maxClaims} />
        <Stat label="Usados en tu caja" value={number(results.used)} detail={`de ${plural(results.obtained, "obtenido", "obtenidos")}`} share={results.used} of={results.obtained} />
        <Stat label="Por usar" value={number(results.toUse)} detail={results.toUse === 0 ? "Ninguno pendiente" : `Vencen el ${longDay(p.expiresAt)}`} />
        <Stat label="Puntos canjeados" value={number(results.pointsRedeemed)} detail={`${number(results.obtained)} × ${number(p.pointsCost)} pts`} />
      </div>

      {results.obtained > 0 && (
        <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
          <section aria-labelledby="semanas" className={`flex flex-col gap-6 p-6 ${card}`}>
            <h2 id="semanas" className={sectionTitle}>Obtenidos por semana</h2>
            <ul className="flex h-52 items-stretch justify-between gap-2 sm:gap-4">
              {results.weeks.map((w) => (
                <li key={w.from} className="flex min-w-0 flex-1 flex-col items-center gap-2 text-body-sm text-lv-on-surface-variant">
                  <span className="sr-only">{weekLabel(w.from, w.to)}: {number(w.obtained)}</span>
                  <span aria-hidden className="flex min-h-0 w-full flex-1 flex-col items-center justify-end gap-1">
                    <span className="tabular-nums">{number(w.obtained)}</span>
                    {/* El 85 % deja lugar para el número sobre la barra más alta. */}
                    <span className="w-full max-w-12 rounded-t-lv-sm bg-lv-primary" style={{ height: `${Math.max((w.obtained / topWeek) * 85, 1)}%` }} />
                  </span>
                  <span aria-hidden className="text-center">{weekLabel(w.from, w.to)}</span>
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="niveles" className={`flex flex-col gap-4 p-6 ${card}`}>
            <h2 id="niveles" className={sectionTitle}>Por nivel de socio</h2>
            <ul className="flex flex-col gap-4">
              {results.byTier.map((t) => (
                <li key={t.tier} className="flex flex-col gap-2 text-body-md text-lv-on-surface">
                  <span className="flex justify-between gap-4"><span>{TIER_LABEL[t.tier]}</span> <span className="font-mono text-mono-md">{number(t.obtained)}</span></span>
                  <Meter value={t.obtained} max={results.obtained} />
                </li>
              ))}
            </ul>
            <p className="text-body-sm text-lv-on-surface-variant">Según el nivel que tienen hoy.</p>
          </section>
        </div>
      )}

      <section aria-labelledby="lo-que-ve" className={`flex flex-col gap-2 p-6 ${card}`}>
        <h2 id="lo-que-ve" className={sectionTitle}>Lo que ve el socio</h2>
        <DataList rows={[
          ["Qué recibe", p.value ?? "Lo que dice la descripción"],
          ["Descripción", p.description],
          ["Quién la puede obtener", `${audience(p.minTier)}, una vez cada uno`],
          ["Límite de cupones", p.maxClaims === null ? "Sin límite" : number(p.maxClaims)],
        ]} />
      </section>

      {p.campaigns.length > 0 && (
        <section aria-labelledby="participa" className={`flex flex-col gap-2 p-6 ${card}`}>
          <h2 id="participa" className={sectionTitle}>Campañas de la plaza en las que participa</h2>
          <ul className="divide-y divide-lv-outline-variant">
            {p.campaigns.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-6 py-2 text-body-md text-lv-on-surface-variant">
                <span className="wrap-anywhere"><span className="text-title-sm text-lv-on-surface">{c.name}</span> · {dateRange(c.startsAt, c.endsAt)}</span>
                <Link href={`${LIST}/plaza?id=${c.id}`} aria-label={`Ver ${c.name}`} className={textLink}>Ver</Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {live && (panel === "end" ? (
        <section aria-label="Confirmar que termina" className={`flex flex-col gap-4 p-6 ${insetCard}`}>
          <p className="text-body-md text-lv-on-surface">
            Nadie más podrá obtenerla y no se puede reactivar. Los cupones ya entregados siguen vigentes hasta el {longDay(p.expiresAt)}.
            {p.campaigns.some((c) => !c.endedAt && new Date(c.endsAt) > new Date()) && " También dejará de verse en la campaña de la plaza; ahí puedes sumar otra."}
          </p>
          <div className="flex flex-wrap gap-3">
            <button id="confirmar-terminar" type="button" disabled={saving} onClick={() => run("/end", "POST", undefined, "La promoción terminó.")} className={dangerButton}>{saving ? "Terminando…" : "Sí, terminar"}</button>
            <button type="button" disabled={saving} onClick={() => closePanel("terminar")} className={outlineButton}>Cancelar</button>
          </div>
        </section>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="text-body-md text-lv-on-surface-variant">Pausarla o terminarla no afecta los cupones ya entregados: siguen vigentes hasta el {longDay(p.expiresAt)}.</p>
          <button id="terminar" type="button" onClick={() => openPanel("end")} className={textLink}>Terminar promoción</button>
        </div>
      ))}
    </div>
  );
}
