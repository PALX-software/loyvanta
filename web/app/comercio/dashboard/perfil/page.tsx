"use client";

import { useEffect, useRef, useState } from "react";
import { UploadIcon } from "../../../components/portal/icons";
import PageHeader from "../../../components/portal/PageHeader";
import StoreLogo from "../../../components/portal/StoreLogo";
import { card, field, fieldLabel, outlineButton, page, primaryButton } from "../../../components/portal/styles";
import { apiFetch, RETAILER_TOKEN_KEY } from "../../../lib/api";
import { LoadingState } from "../../../lib/resource";
import StoreCard from "../StoreCard";

interface StoreData {
  name: string;
  category: string;
  location: string | null;
  tagline: string | null;
  perks: string | null;
  logoUrl: string | null;
  coverUrl: string | null;
  pointsPerUnit: number;
}

export default function BrandProfilePage() {
  const [store, setStore] = useState<StoreData | null>(null);
  const [tagline, setTagline] = useState("");
  const [perks, setPerks] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [coverUrl, setCoverUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  // Imágenes tal como están guardadas: solo se envían si cambian, para que un valor antiguo
  // que ya no pasa la validación no impida guardar el lema o los servicios destacados.
  const savedImages = useRef({ logoUrl: "", coverUrl: "" });

  function retry() {
    setLoadFailed(false);
    load();
  }

  function load() {
    apiFetch<{ store: StoreData }>("/retailer/me", RETAILER_TOKEN_KEY)
      .then(({ store }) => {
        setStore(store);
        setTagline(store.tagline ?? "");
        setPerks(store.perks ?? "");
        setLogoUrl(store.logoUrl ?? "");
        setCoverUrl(store.coverUrl ?? "");
        savedImages.current = { logoUrl: store.logoUrl ?? "", coverUrl: store.coverUrl ?? "" };
      })
      .catch(() => setLoadFailed(true));
  }

  useEffect(load, []);

  async function uploadLogo(file: File) {
    setActionError(null);
    const form = new FormData();
    form.append("file", file);
    try {
      const result = await apiFetch<{ url: string }>("/retailer/upload", RETAILER_TOKEN_KEY, {
        method: "POST",
        body: form,
      });
      setLogoUrl(result.url);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "No se pudo subir la imagen.");
    }
  }

  async function save() {
    setSaving(true);
    setSaved(false);
    setActionError(null);
    try {
      const body: Record<string, string> = { tagline, perks };
      if (logoUrl !== savedImages.current.logoUrl) body.logoUrl = logoUrl;
      if (coverUrl !== savedImages.current.coverUrl) body.coverUrl = coverUrl;
      await apiFetch("/retailer/store", RETAILER_TOKEN_KEY, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      savedImages.current = { logoUrl, coverUrl };
      setSaved(true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "No se pudieron guardar los cambios.");
    } finally {
      setSaving(false);
    }
  }

  const header = <PageHeader title="Perfil de marca" description="Tu logotipo, tu lema y tus servicios aparecen en el directorio que ven los socios." />;

  if (!store) {
    return <div className={page}>{header}<LoadingState resource={{ failed: loadFailed, reload: retry }} label="tu perfil" /></div>;
  }

  return (
    <div className={page}>
      {header}

      <div className="grid items-start gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className={`flex flex-col gap-6 p-6 ${card}`}>
          <div role="group" aria-labelledby="logotipo" className="flex flex-col gap-2">
            <p id="logotipo" className={fieldLabel}>Logotipo</p>
            <div className="flex flex-wrap items-center gap-4">
              <StoreLogo name={store.name} logoUrl={logoUrl} />
              <div className="flex flex-col items-start gap-1">
                <button type="button" onClick={() => logoInputRef.current?.click()} className={`gap-2 ${outlineButton}`}>
                  <UploadIcon className="h-5 w-5" />
                  Subir logotipo
                </button>
                <p className="text-body-md text-lv-on-surface-variant">PNG o JPG cuadrado, ideal 500 × 500 px.</p>
              </div>
              <input
                ref={logoInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) uploadLogo(file);
                }}
              />
            </div>
          </div>

          <label className={fieldLabel}>
            Lema
            <input
              value={tagline}
              maxLength={120}
              onChange={(e) => setTagline(e.target.value)}
              placeholder="Ej. Bienestar cotidiano, a tu ritmo y cerca de ti."
              className={field}
            />
          </label>

          <label className={fieldLabel}>
            Servicios destacados (hasta 10, separados por coma)
            <input
              value={perks}
              maxLength={300}
              onChange={(e) => setPerks(e.target.value)}
              placeholder="Envío a domicilio, Pago con tarjeta"
              className={field}
            />
          </label>

          {saved && <p role="status" className="text-body-md text-lv-success">Perfil actualizado.</p>}
          {actionError && <p role="alert" className="text-body-md text-lv-error">{actionError}</p>}

          <button type="button" onClick={save} disabled={saving} className={`self-start ${primaryButton}`}>
            {saving ? "Guardando…" : "Guardar cambios"}
          </button>
        </div>

        <section aria-label="Vista previa" className="flex flex-col gap-2">
          <p className={fieldLabel}>Vista previa</p>
          <div className={`p-6 ${card}`}>
            <StoreCard name={store.name} logoUrl={logoUrl} tagline={tagline} perks={perks.split(",").map((p) => p.trim()).filter(Boolean)} />
          </div>
        </section>
      </div>
    </div>
  );
}
