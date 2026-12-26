"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { NOTICE_TEXT_VERSION } from "../../lib/memberNotice";
import { PRIVACY_ADDRESS, PRIVACY_EMAIL, PRIVACY_RESPONSIBLE } from "../pending";

const link = "font-semibold text-lv-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lv-primary";
const updated = new Date(`${NOTICE_TEXT_VERSION}T12:00:00Z`).toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-display text-headline-sm text-lv-on-surface">{title}</h2>
      <div className="flex flex-col gap-2 text-body-md text-lv-on-surface-variant">{children}</div>
    </section>
  );
}
const List = ({ children }: { children: ReactNode }) => <ul className="list-disc space-y-1 pl-6">{children}</ul>;
const Strong = ({ children }: { children: ReactNode }) => <strong className="text-lv-on-surface">{children}</strong>;
const Email = () => <a className={link} href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>;

/** Texto del aviso. Al cambiarlo, cambia también NOTICE_TEXT_VERSION. */
export default function MemberNotice() {
  return (
    <>
      <p className="text-body-sm text-lv-on-surface-variant">Última actualización: {updated}</p>
      <Section title="Responsable">
        <p>
          <Strong>{PRIVACY_RESPONSIBLE}</Strong>, persona física que opera la marca Loyvanta by Zeqhora, con domicilio en {PRIVACY_ADDRESS}, es
          responsable de los datos personales de tu cuenta de socio. Para cualquier tema de privacidad escribe a <Email />.
        </p>
        <p>
          Este aviso cubre tu cuenta de socio en la app y en el sitio web. El formulario para solicitar una demo tiene{" "}
          <Link href="/aviso-de-privacidad" className={link}>su propio aviso</Link>.
        </p>
      </Section>
      <Section title="Qué datos usamos">
        <List>
          <li><Strong>Para tu cuenta:</Strong> nombre, correo, contraseña (la guardamos protegida, de modo que no podemos leerla) y la plaza que elegiste.</li>
          <li><Strong>Los que se generan al usarla:</Strong> código de socio, nivel, puntos, fecha de registro, último uso, visitas, compras registradas por los locales (local, monto, fecha y referencia del ticket, si el local la captura), recompensas y cupones (también en qué local y cuándo los usaste).</li>
          <li><Strong>Tu ubicación, solo si la permites:</Strong> la app la consulta para comprobar que estás cerca de un local y para mostrarte a qué distancia están. No guardamos tus coordenadas en tu cuenta. Si haces check-in, guardamos el local y la fecha.</li>
          <li><Strong>Tus preguntas al Asistente</Strong> y las respuestas que recibes.</li>
          <li><Strong>Datos técnicos:</Strong> los necesarios para mantener tu sesión y proteger el servicio, como la dirección IP desde la que te conectas.</li>
        </List>
        <p>No pedimos datos sensibles ni datos de tarjetas. Ser socio no tiene costo.</p>
      </Section>
      <Section title="Para qué los usamos">
        <p>Los usamos para darte el servicio:</p>
        <List>
          <li>crear tu cuenta y darte acceso;</li>
          <li>registrar tus compras y visitas, y sumar o descontar tus puntos;</li>
          <li>entregarte recompensas y cupones;</li>
          <li>responder tus preguntas y atender aclaraciones;</li>
          <li>detectar compras atípicas y prevenir abusos.</li>
        </List>
        <p>No los usamos para enviarte publicidad ni los vendemos. Si un día queremos usarlos para algo más, te pediremos permiso antes.</p>
      </Section>
      <Section title="Quién ve tus datos">
        <List>
          <li><Strong>El local donde compras:</Strong> al capturar tu código ve tu nombre, código, nivel y saldo de puntos, para registrar tu compra. En sus reportes solo ve totales.</li>
          <li><Strong>La administración de tu plaza:</Strong> ve totales. Si una compra es atípica, ve tu código de socio y el detalle de esa compra, sin tu nombre ni tu correo.</li>
          <li><Strong>Nuestros proveedores:</Strong> nos dan alojamiento, base de datos, envío de correo y el servicio del Asistente. Tratan los datos por cuenta nuestra y solo para prestarnos ese servicio. Pueden guardarlos fuera de México, principalmente en Estados Unidos.</li>
        </List>
        <p>También podemos entregar datos cuando una autoridad competente lo exija conforme a la ley.</p>
      </Section>
      <Section title="Asistente">
        <p>
          Las respuestas del Asistente se generan de forma automática. Para responderte, tus preguntas y la información de tu cuenta que haga falta, como
          puntos, nivel, movimientos o cupones, se envían a un proveedor en Estados Unidos. No escribas datos sensibles ni de otras personas. Puedes usar
          Loyvanta sin usar el Asistente.
        </p>
      </Section>
      <Section title="Edad mínima">
        <p>Debes tener al menos 18 años para registrarte. Si sabemos que una cuenta es de una persona menor de edad, la eliminaremos.</p>
      </Section>
      <Section title="Cómo eliminar tu cuenta">
        <p>
          Puedes eliminarla en tu Perfil, en la app o en la web, o pedirlo a <Email />. Al hacerlo pierdes tus puntos y cupones, y no se pueden recuperar. Si
          tienes cuenta en más de una plaza, cada una se elimina por separado. <Link href="/eliminar-cuenta" className={link}>Ver los pasos</Link>.
        </p>
      </Section>
      <Section title="Tus derechos">
        <p>
          Puedes pedir acceso a tus datos, corregirlos, cancelarlos u oponerte a su uso, y también retirar tu consentimiento. Escribe a <Email /> con tu
          nombre, el correo de tu cuenta, tu plaza y lo que solicitas. Podemos pedirte que acredites tu identidad.
        </p>
        <p>
          Te responderemos en un máximo de 20 días hábiles y, si procede, lo haremos efectivo dentro de los 15 días hábiles siguientes. Si no estás conforme,
          puedes acudir a la autoridad de protección de datos personales (hoy, la Secretaría Anticorrupción y Buen Gobierno).
        </p>
        <p>Puedes quitar el permiso de ubicación cuando quieras en los ajustes de tu teléfono. Solo dejarás de poder hacer check-in y ver distancias.</p>
      </Section>
      <Section title="Conservación">
        <List>
          <li><Strong>Tu cuenta y tus movimientos:</Strong> mientras tu cuenta esté activa. Si pasan 24 meses sin uso, te avisaremos por correo y 30 días después la eliminaremos si no vuelves a entrar.</li>
          <li><Strong>Tus preguntas al Asistente:</Strong> 12 meses como máximo.</li>
          <li><Strong>Si eliminas tu cuenta:</Strong> borramos tus datos o los separamos de tu identidad. Solo conservamos lo que la ley nos obligue a guardar y durante el tiempo que exija.</li>
        </List>
      </Section>
      <Section title="Cookies y rastreo">
        <p>No usamos cookies de publicidad ni herramientas de rastreo. En tu navegador o teléfono guardamos solo lo necesario para mantener tu sesión y recordar tu plaza.</p>
      </Section>
      <Section title="Cambios a este aviso">
        <p>Publicaremos los cambios en esta misma página con su fecha. Si cambia para qué usamos tus datos, te lo diremos en la app y en el sitio antes de aplicarlo.</p>
      </Section>
    </>
  );
}
