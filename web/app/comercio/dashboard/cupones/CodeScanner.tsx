"use client";

import { useEffect, useRef, useState } from "react";
import { outlineButton } from "../../../components/portal/styles";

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
  const [error, setError] = useState<string | null>(null);
  const found = useRef(onCode);
  useEffect(() => { found.current = onCode; });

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
      // La librería solo se descarga al usar la cámara.
      const [{ default: jsQR }, camera] = await Promise.all([
        import("jsqr"),
        navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false }),
      ]);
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
      timer = setInterval(() => {
        if (!view.videoWidth) return;
        canvas.width = Math.min(SCAN_WIDTH, view.videoWidth);
        canvas.height = Math.round((canvas.width * view.videoHeight) / view.videoWidth);
        context.drawImage(view, 0, 0, canvas.width, canvas.height);
        const code = jsQR(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data;
        if (!code) return;
        stop();
        found.current(code);
      }, SCAN_MS);
    })().catch((err) => {
      if (stopped) return;
      stop();
      setError(cameraError(err));
    });
    return stop;
  }, []);

  return (
    <div className="flex flex-col items-start gap-3">
      {error
        ? <p role="alert" className="text-body-md text-lv-error">{error}</p>
        : (
          <>
            <p role="status" className="text-body-md text-lv-on-surface-variant">Apunta la cámara al QR del cupón.</p>
            <video ref={video} muted playsInline aria-label="Vista de la cámara" className="aspect-square w-full max-w-sm rounded-lv-lg bg-lv-surface-container-highest object-cover" />
          </>
        )}
      <button type="button" onClick={onClose} className={outlineButton}>Cerrar cámara</button>
    </div>
  );
}
