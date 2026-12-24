"use client";

import { useRef, useState } from "react";
import { amberPill, card, errorPill, greenPill, outlineButton, sectionTitle } from "../../components/portal/styles";
import { ApiError, apiFetch, SUPERADMIN_TOKEN_KEY } from "../../lib/api";
import { LoadingState, useApiResource } from "../../lib/resource";
import { count } from "../ui";

interface Renewal {
  id: string;
  plaza: string;
  /** null: paga la plaza. */
  store: string | null;
  planName: string;
  total: number;
  renewsAt: string;
  sentAt: string | null;
  due: boolean;
  /** Sin aviso, o avisada con menos de cinco días. */
  late: boolean;
}

const date = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "long", timeZone: "America/Mexico_City" });
const pesos = (value: number) => `$${value.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN`;

/** Planes que se renuevan pronto y si ya se avisó por correo. No aparece cuando no hay ninguno. */
export default function RenewalNotices() {
  const resource = useApiResource<{ mailReady: boolean; renewals: Renewal[] }>("superadmin", "/superadmin/billing/renewals");
  const { data } = resource;
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  async function send() {
    if (sending) return;
    setSending(true);
    setNotice("");
    setError(null);
    try {
      const { sent, failed, withoutAccount, remaining } = await apiFetch<{ sent: number; failed: number; withoutAccount: number; remaining: number }>("/superadmin/billing/renewals/notify", SUPERADMIN_TOKEN_KEY, {
        method: "POST",
        signal: AbortSignal.timeout(120000),
      });
      const retry = failed - withoutAccount;
      const problems = [
        retry > 0 && `No pudimos enviar ${count(retry, "aviso", "avisos")}. Intenta de nuevo en 20 minutos.`,
        withoutAccount > 0 && `${count(withoutAccount, "cliente no tiene", "clientes no tienen")} una cuenta a la cual avisar: créala en Plazas.`,
        remaining > 0 && `${remaining === 1 ? "Falta" : "Faltan"} ${count(remaining, "cliente", "clientes")} por revisar. Vuelve a pulsar el botón.`,
      ].filter(Boolean);
      if (problems.length) setError(problems.join(" "));
      if (sent || !problems.length) setNotice(sent ? `${sent === 1 ? "Se envió" : "Se enviaron"} ${count(sent, "aviso", "avisos")}.` : "No hay avisos por enviar todavía.");
      resource.reload();
      // El botón desaparece cuando ya no falta ninguno.
      heading.current?.focus();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "No pudimos confirmar el envío. Actualiza la página antes de volver a intentarlo.");
    } finally {
      setSending(false);
    }
  }

  if (data && !data.renewals.length && !notice && !error) return null;
  return (
    <section aria-labelledby="renovaciones" className={`flex flex-col gap-4 p-6 ${card}`}>
      <div className="max-w-2xl">
        <h2 ref={heading} id="renovaciones" tabIndex={-1} className={`outline-none ${sectionTitle}`}>Próximas renovaciones</h2>
        <p className="mt-1 text-body-md text-lv-on-surface-variant">
          Cada cliente debe recibir un correo al menos cinco días naturales antes del cobro, para que pueda cancelar. La tarea diaria los envía desde siete días antes.
        </p>
      </div>
      <p role="status" className={notice ? "text-body-md text-lv-primary" : "sr-only"}>{notice}</p>
      {data && !data.mailReady && <p className="text-body-md text-lv-error">El correo de Loyvanta no está configurado: no se está enviando ningún aviso.</p>}
      {error && <p role="alert" className="text-body-md text-lv-error">{error}</p>}
      {!data ? <LoadingState resource={resource} label="las renovaciones" /> : (
        <>
          <ul className="divide-y divide-lv-outline-variant">
            {data.renewals.map((r) => (
              <li key={r.id} className="flex flex-col items-start justify-between gap-2 py-3 sm:flex-row sm:items-center">
                <div className="min-w-0">
                  <p className="text-title-sm text-lv-on-surface wrap-anywhere">{r.store ?? r.plaza}</p>
                  <p className="text-body-md text-lv-on-surface-variant wrap-anywhere">{r.store && `${r.plaza} · `}{r.planName} · {pesos(r.total)} el {date(r.renewsAt)}</p>
                </div>
                {r.sentAt
                  ? <span className={r.late ? amberPill : greenPill}>{r.late ? "Avisado tarde, el" : "Avisado el"} {date(r.sentAt)}</span>
                  : <span className={r.late ? errorPill : amberPill}>{r.late ? "Sin aviso a tiempo" : "Aviso pendiente"}</span>}
              </li>
            ))}
          </ul>
          {data.mailReady && data.renewals.some((r) => r.due) && (
            <button type="button" disabled={sending} onClick={send} className={`self-start ${outlineButton}`}>{sending ? "Enviando…" : "Enviar avisos pendientes"}</button>
          )}
        </>
      )}
    </section>
  );
}
