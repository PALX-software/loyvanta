"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch, fileUrl, RETAILER_TOKEN_KEY } from "../../../lib/api";
import { LoadingState } from "../../../lib/resource";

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

  if (!store) {
    return <div className="p-10"><LoadingState resource={{ failed: loadFailed, reload: retry }} label="tu perfil" className="text-black" /></div>;
  }

  return (
    <div className="mx-auto max-w-3xl px-8 py-10">
      <h1 className="text-xl font-bold uppercase tracking-wide">Perfil de marca</h1>
      <p className="mt-1 text-sm text-black/50">
        Así se verá tu marca para los socios de Loyvanta. {store.name} · {store.category}
      </p>

      <div className="mt-8 rounded-2xl bg-white p-6 shadow-sm">
        <label className="block">
          <span className="text-xs font-semibold uppercase tracking-wide text-black/50">Logotipo</span>
          <div className="mt-2 flex items-center gap-4">
            <button
              type="button"
              onClick={() => logoInputRef.current?.click()}
              className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-black/15 bg-mp-surface"
            >
              {logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={fileUrl(logoUrl) ?? undefined} alt="" className="h-full w-full object-cover" />
              ) : (
                <span className="text-xl text-black/30">🖼️</span>
              )}
            </button>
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
            <p className="text-xs text-black/40">PNG o JPG cuadrado, ideal 500x500px.</p>
          </div>
        </label>

        <label className="mt-6 block">
          <span className="text-xs font-semibold uppercase tracking-wide text-black/50">Lema</span>
          <input
            value={tagline}
            onChange={(e) => setTagline(e.target.value)}
            placeholder="Ej. Bienestar cotidiano, a tu ritmo y cerca de ti."
            className="mt-1.5 w-full rounded-lg border border-black/10 px-3.5 py-2.5 text-sm outline-none focus:border-black"
          />
        </label>

        <label className="mt-6 block">
          <span className="text-xs font-semibold uppercase tracking-wide text-black/50">Servicios destacados (separados por coma)</span>
          <input
            value={perks}
            onChange={(e) => setPerks(e.target.value)}
            placeholder="Envío a domicilio, Pago con tarjeta"
            className="mt-1.5 w-full rounded-lg border border-black/10 px-3.5 py-2.5 text-sm outline-none focus:border-black"
          />
        </label>

        {saved && <p className="mt-4 text-xs font-semibold text-green-600">Perfil actualizado.</p>}
        {actionError && <p role="alert" className="mt-4 text-xs font-semibold text-red-600">{actionError}</p>}

        <button
          onClick={save}
          disabled={saving}
          className="mt-6 rounded-lg bg-black px-6 py-3 text-xs font-bold tracking-wide text-white hover:bg-black/80 disabled:opacity-60"
        >
          {saving ? "GUARDANDO..." : "GUARDAR CAMBIOS"}
        </button>
      </div>
    </div>
  );
}
