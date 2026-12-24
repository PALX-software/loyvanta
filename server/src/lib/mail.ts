import nodemailer, { SMTPTransportOptions } from "nodemailer";

// Correo saliente por SMTP, con cualquier proveedor. Sin SMTP_URL y MAIL_FROM no se envía nada.

export type Mail = { to: string[]; subject: string; text: string; html: string };

const ADDRESS = /^[^\s<>@",;:]+@[^\s<>@",;:]+\.[^\s<>@",;:]+$/;
const isLocal = (host: string) => ["localhost", "127.0.0.1"].includes(host);

function settings(env: NodeJS.ProcessEnv) {
  if (!env.SMTP_URL || !env.MAIL_FROM || !ADDRESS.test(env.MAIL_FROM)) return null;
  let url: URL;
  let auth: { user: string; pass: string } | undefined;
  try {
    url = new URL(env.SMTP_URL);
    // Un % sin escapar también es una dirección no válida.
    if (url.username) auth = { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) };
  } catch {
    return null;
  }
  if (!["smtp:", "smtps:"].includes(url.protocol) || !url.hostname) return null;
  const secure = url.protocol === "smtps:";
  const options: SMTPTransportOptions = {
    host: url.hostname,
    port: Number(url.port) || (secure ? 465 : 587),
    secure,
    // Fuera de la propia máquina, la contraseña y el correo solo viajan cifrados.
    requireTLS: !secure && !isLocal(url.hostname),
    ...(auth ? { auth } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  };
  return { options, from: env.MAIL_FROM };
}

export const isMailConfigured = (env: NodeJS.ProcessEnv = process.env) => settings(env) !== null;

/** Entrega el correo al servidor SMTP y devuelve a quiénes aceptó. Falla si no aceptó a nadie. */
export async function sendMail(mail: Mail) {
  const config = settings(process.env);
  if (!config) throw new Error("El correo no está configurado");
  const transport = nodemailer.createTransport(config.options);
  try {
    const info = await transport.sendMail({ from: { name: "Loyvanta", address: config.from }, ...mail });
    const rejected = new Set(info.rejected.map((address) => address.toLowerCase()));
    return mail.to.filter((address) => !rejected.has(address.toLowerCase()));
  } finally {
    transport.close();
  }
}

export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
