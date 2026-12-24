"use client";

import { useId, useState } from "react";
import { formatCoordinates } from "../../lib/coordinates";
import { PinIcon } from "./icons";
import { field, fieldLabel, outlineButton } from "./styles";

/** El check-in acepta 60 m por omisión: una lectura menos precisa pondría el local en otro lugar. */
const MAX_ACCURACY_M = 50;

/** Coordenadas del local para el check-in: se pegan de un mapa o se toman del dispositivo. */
export default function LocationField({ value, onChange, className = "" }: { value: string; onChange: (value: string) => void; className?: string }) {
  const id = useId();
  const [status, setStatus] = useState<{ message: string; error: boolean } | null>(null);
  const [locating, setLocating] = useState(false);

  function locate() {
    if (!navigator.geolocation) return setStatus({ message: "Este navegador no comparte la ubicación. Pega las coordenadas.", error: true });
    setLocating(true);
    setStatus(null);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating(false);
        const meters = Math.round(coords.accuracy);
        if (coords.accuracy > MAX_ACCURACY_M) {
          return setStatus({ message: `La lectura tiene un margen de ${meters} m y no es confiable. Inténtalo desde un celular o pega las coordenadas.`, error: true });
        }
        onChange(formatCoordinates(coords));
        setStatus({ message: `Ubicación tomada, con un margen de ${meters} m.`, error: false });
      },
      () => {
        setLocating(false);
        setStatus({ message: "No pudimos leer tu ubicación. Revisa el permiso del navegador o pega las coordenadas.", error: true });
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  }

  return (
    <div className={`flex flex-col gap-2 ${className}`}>
      <div>
        <label htmlFor={id} className={fieldLabel}>Coordenadas para el check-in</label>
        <input id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder="Ej. 19.041400, -98.206300" aria-describedby={`${id}-ayuda`} className={field} />
      </div>
      <p id={`${id}-ayuda`} className="text-body-md text-lv-on-surface-variant">
        Cópialas de Google Maps o usa tu ubicación si estás en el local. Sin ellas, los socios no pueden hacer check-in ahí.
      </p>
      <button type="button" onClick={locate} disabled={locating} className={`gap-2 self-start ${outlineButton}`}>
        <PinIcon className="h-5 w-5" />
        {locating ? "Buscando…" : "Usar mi ubicación actual"}
      </button>
      <p role="status" className={`text-body-md ${status?.error ? "text-lv-error" : "text-lv-on-surface-variant"}`}>{status?.message}</p>
    </div>
  );
}
