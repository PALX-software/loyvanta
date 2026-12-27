import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";

const CONSENT_KEY = "loyvanta_assistant_consent";

/**
 * Permiso del socio para enviar sus preguntas y datos al proveedor del Asistente. Se pide una vez por
 * cuenta en cada dispositivo. `accepted` es null mientras se lee; si no se puede leer, se pregunta.
 */
export function useAssistantConsent(userId: string): { accepted: boolean | null; accept: () => void } {
  const [accepted, setAccepted] = useState<boolean | null>(null);

  useEffect(() => {
    let current = true;
    setAccepted(null);
    AsyncStorage.getItem(CONSENT_KEY)
      .catch(() => null)
      .then((saved) => {
        if (current) setAccepted(Boolean(userId) && saved === userId);
      });
    return () => {
      current = false;
    };
  }, [userId]);

  const accept = () => {
    setAccepted(true);
    // Si no se guarda, se vuelve a preguntar la próxima vez.
    void AsyncStorage.setItem(CONSENT_KEY, userId).catch(() => undefined);
  };
  return { accepted, accept };
}
