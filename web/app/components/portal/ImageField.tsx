"use client";

import { useId, useRef } from "react";
import { fileUrl } from "../../lib/api";
import { UploadIcon } from "./icons";
import { fieldLabel, insetCard, outlineButton } from "./styles";

/** Imagen con vista previa y botón para elegir otra; quien la usa sube el archivo. */
export default function ImageField({ label, hint, url, onFile }: { label: string; hint: string; url: string; onFile: (file: File) => void }) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const preview = fileUrl(url);
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-1">
      <p id={id} className={fieldLabel}>{label}</p>
      <div className={`flex flex-1 flex-wrap items-center gap-4 p-4 ${insetCard}`}>
        {preview && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt="" className="h-16 w-16 shrink-0 rounded-lv-md object-cover" />
        )}
        <div className="flex flex-col items-start gap-2">
          <button type="button" aria-describedby={`${id}-ayuda`} onClick={() => inputRef.current?.click()} className={`gap-2 ${outlineButton}`}>
            <UploadIcon className="h-5 w-5" />
            {preview ? "Cambiar" : "Seleccionar archivo"}
          </button>
          <p id={`${id}-ayuda`} className="text-body-md text-lv-on-surface-variant">{hint}</p>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onFile(file);
            // Permite volver a elegir el mismo archivo si la carga falló.
            e.target.value = "";
          }}
        />
      </div>
    </div>
  );
}
