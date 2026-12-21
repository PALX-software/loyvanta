"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch, fileUrl, RETAILER_TOKEN_KEY } from "../../../lib/api";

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
  const logoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    apiFetch<{ store: StoreData }>("/retailer/me", RETAILER_TOKEN_KEY).then(({ store }) => {
      setStore(store);
      setTagline(store.tagline ?? "");
      setPerks(store.perks ?? "");
      setLogoUrl(store.logoUrl ?? "");
      setCoverUrl(store.coverUrl ?? "");
    });
  }, []);

  async function uploadLogo(file: File) {
    const form = new FormData();
    form.append("file", file);
    const result = await apiFetch<{ url: string }>("/retailer/upload", RETAILER_TOKEN_KEY, {
      method: "POST",
      body: form,
    });
    setLogoUrl(result.url);
  }

  async function save() {
    setSaving(true);
    setSaved(false);
    try {
      await apiFetch("/retailer/store", RETAILER_TOKEN_KEY, {
        method: "PATCH",
        body: JSON.stringify({ tagline, perks, logoUrl, coverUrl }),
      });
      setSaved(true);
    } finally {
      setSaving(false);
    }
  }

  if (!store) return <div className="p-10 text-black/50">Cargando...</div>;

  return (
    <div className="mx-auto max-w-3xl px-8 py-10">
      <h1 className="text-xl font-bold uppercase tracking-wide">Brand Profile</h1>
      <p className="mt-1 text-sm text-black/50">
        Así se verá tu marca para los miembros de Loyvanta. {store.name} · {store.category}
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
          <span className="text-xs font-semibold uppercase tracking-wide text-black/50">Tagline</span>
          <input
            value={tagline}
            onChange={(e) => setTagline(e.target.value)}
            placeholder="Ej. Elevando cada detalle cotidiano a una experiencia de lujo."
            className="mt-1.5 w-full rounded-lg border border-black/10 px-3.5 py-2.5 text-sm outline-none focus:border-black"
          />
        </label>

        <label className="mt-6 block">
          <span className="text-xs font-semibold uppercase tracking-wide text-black/50">Perks destacados (separados por coma)</span>
          <input
            value={perks}
            onChange={(e) => setPerks(e.target.value)}
            placeholder="Membresía Gold, Envío Prioritario"
            className="mt-1.5 w-full rounded-lg border border-black/10 px-3.5 py-2.5 text-sm outline-none focus:border-black"
          />
        </label>

        {saved && <p className="mt-4 text-xs font-semibold text-green-600">Perfil actualizado.</p>}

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
