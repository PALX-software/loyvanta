"use client";

import { useEffect, useRef, useState } from "react";
import { outlineButton } from "../../../components/portal/styles";

/** Un cupón: seis letras o números. El QR de socio y los menús no lo son. */
const COUPON_CODE = /^[2-9A-HJKMNP-Z]{6}$/;
const SCAN_MS = 200;
/** Basta para un QR de seis caracteres y no carga el teléfono. */
const SCAN_WIDTH = 480;

const cameraError = (error: unknown) =>
  error instanceof DOMException && error.name === "NotAllowedError"
    ? "Tu navegador no tiene permiso para usar la cámara. Dale permiso o escribe el código."
    : "No pudimos abrir la cámara. Escribe el código.";

/** Lee el QR del socio con la cámara. Las imágenes no salen del dispositivo. */
export default function CodeScanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState("Abriendo la cámara…");
  const [attempt, setAttempt] = useState(0);
  const found = useRef(onCode);
  useEffect(() => { found.current = onCode; });

  // El botón que abrió la cámara desaparece.
  useEffect(() => { closeButton.current?.focus(); }, []);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
      stopped = true;
      clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };

    (async () => {
      // La librería solo se descarga al usar la cámara, y antes de encenderla.
      const { default: jsQR } = await import("jsqr");
      if (stopped) return;
      const camera = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      stream = camera;
      // Se cerró mientras se pedía permiso.
      if (stopped) return stop();
      const view = video.current;
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!view || !context) throw new Error("Sin vista de cámara");
      view.srcObject = camera;
      await view.play();
      if (stopped) return;
      setHint("Apunta la cámara al QR del cupón.");
      timer = setInterval(() => {
        if (!view.videoWidth) return;
        canvas.width = Math.min(SCAN_WIDTH, view.videoWidth);
        canvas.height = Math.round((canvas.width * view.videoHeight) / view.videoWidth);
        context.drawImage(view, 0, 0, canvas.width, canvas.height);
        const code = jsQR(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data;
        if (!code) return;
        if (!COUPON_CODE.test(code)) return setHint("Ese QR no es de un cupón. Pide al socio que toque «Usar cupón».");
        stop();
        found.current(code);
      }, SCAN_MS);
    })().catch((err) => {
      if (stopped) return;
      stop();
      setError(cameraError(err));
    });
    return stop;
  }, [attempt]);

  return (
    <div className="flex flex-col items-start gap-3">
      {error
        ? <p role="alert" className="text-body-md text-lv-error">{error}</p>
        : (
          <>
            <p role="status" className="text-body-md text-lv-on-surface-variant">{hint}</p>
            <video ref={video} muted playsInline aria-label="Vista de la cámara" className="aspect-square w-full max-w-sm rounded-lv-lg bg-lv-surface-container-highest object-cover" />
          </>
        )}
      <div className="flex flex-wrap gap-3">
        {error && <button type="button" onClick={() => { setError(null); setHint("Abriendo la cámara…"); setAttempt((n) => n + 1); closeButton.current?.focus(); }} className={outlineButton}>Reintentar</button>}
        <button ref={closeButton} type="button" onClick={onClose} className={outlineButton}>{error ? "Cerrar" : "Cerrar cámara"}</button>
      </div>
    </div>
  );
}
