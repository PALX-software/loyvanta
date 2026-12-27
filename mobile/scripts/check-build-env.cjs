// Detiene la compilación si falta la dirección de la API: sin ella la app se cierra al abrirse.
// Se ejecuta solo en los servidores de compilación (eas-build-pre-install, en package.json).
const url = process.env.EXPO_PUBLIC_API_URL?.trim() ?? "";
if (!/^https:\/\/[^/\s]+$/i.test(url)) {
  console.error("Define EXPO_PUBLIC_API_URL en el entorno de compilación: https://… y sin barra final.");
  process.exit(1);
}
