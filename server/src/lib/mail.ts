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
    connectionTimeout: 5_000,
    greetingTimeout: 5_000,
    socketTimeout: 10_000,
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

export const longDate = (date: Date) =>
  date.toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Mexico_City" });

const HELP = "¿Tienes dudas? Escríbenos a hola@loyvanta.com.mx.";

/** Cuerpo de un correo de Loyvanta, en texto y en HTML: párrafos, un botón y la dirección de ayuda. */
export function mailBody(lines: string[], action: { label: string; url: string }): Pick<Mail, "text" | "html"> {
  return {
    text: [...lines, `${action.label}: ${action.url}`, HELP].join("\n\n"),
    html: `<!doctype html><html lang="es"><body style="margin:0;padding:24px;background:#f8faf8;font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#191c1b">
<div style="max-width:560px;margin:0 auto;padding:24px;background:#ffffff;border:1px solid #c0c9c3;border-radius:12px">
<p style="margin:0 0 16px;font-size:20px;font-weight:bold;color:#003925">Loyvanta</p>
${lines.map((line) => `<p style="margin:0 0 16px">${escapeHtml(line)}</p>`).join("\n")}
<p style="margin:0 0 16px"><a href="${escapeHtml(action.url)}" style="display:inline-block;padding:12px 20px;background:#003925;color:#ffffff;text-decoration:none;border-radius:8px">${escapeHtml(action.label)}</a></p>
<p style="margin:0;font-size:14px;color:#404944">${escapeHtml(HELP)}</p>
</div></body></html>`,
  };
}
