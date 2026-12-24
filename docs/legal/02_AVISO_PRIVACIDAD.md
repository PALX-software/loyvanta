# Aviso integral de privacidad de Loyvanta

**Borrador 0.2, no publicado.**

> **Socios.** El aviso de las cuentas de socio ya tiene texto propio, con las siete decisiones que José Luis aceptó el 24 de diciembre de 2026: `web/app/aviso-de-privacidad/socios/MemberNotice.tsx`. Está cerrado hasta la revisión legal y se publica con `MEMBER_NOTICE_VERSION` (`DEPLOYMENT.md`). Este documento queda como base para lo que falta: representantes, locatarios, datos fiscales y pagos.

| Decisión para socios | Acordado |
|---|---|
| Responsable | Solo Loyvanta. Debe coincidir con el contrato de cada plaza |
| Edad mínima | 18 años, confirmada al registrarse |
| Conservación | Cuenta: 24 meses sin uso, aviso por correo y 30 días para entrar. Preguntas al Asistente: 12 meses |
| Baja | En la app, en la web y por correo |
| Asistente | Se dice que es automático y que lo procesa un proveedor en Estados Unidos, sin su marca |
| Publicidad | No se envía |
| Contacto | Domicilio publicado y hola@loyvanta.com.mx; contesta José Luis |

## Responsable y alcance

JOSE LUIS PALILLERO HUERTA, persona física que opera Loyvanta, con domicilio en Calle 30 número 19, Col. Zona Cementos Atoyac, C.P. 72023, Puebla, Puebla, atiende privacidad en hola@loyvanta.com.mx; comprobar recepción y suplencia antes de adoptar este aviso. Este aviso cubre sus tratamientos propios para la aplicación de lealtad y la relación comercial.

## Información y finalidades propuestas

| Categoría, únicamente si se utiliza | Finalidad |
|---|---|
| Nombre, contacto e identificador de cuenta | Registro, acceso y atención |
| Programa, compras elegibles, puntos y canjes | Administrar recompensas y aclaraciones |
| Representante, negocio y datos fiscales | Contratación y facturación |
| Orden, monto, estado y referencia de pago | Conciliación de cobros y devoluciones |
| Eventos técnicos, accesos y alertas relacionadas con movimientos | Operación, revisión de incidencias y prevención de abuso |
| Ubicación puntual proporcionada al hacer check-in | Comprobar cercanía a una tienda y acreditar la visita |
| Preguntas, respuestas y referencias de consultas dentro del servicio | Atender consultas y registrar su ejecución |
| Mensajes enviados a soporte | Resolver solicitudes |

La cuenta utiliza plaza elegida, nombre, correo, credencial de acceso, código de miembro, nivel y movimientos. El mismo correo puede tener cuentas distintas por plaza; no se presume un saldo o membresía compartidos entre plazas. También existen cuentas de superadministración y registros de sus acciones vinculados a identificadores y fechas. La ubicación se solicita para check-in; rechazar el permiso impide esa función. La ruta revisada no guarda las coordenadas del usuario como campos del movimiento, pero la visita y su fecha sí se registran. No se afirma ausencia de ubicación en registros de infraestructura sin verificarlos. No envíes datos sensibles ni información ajena a la consulta. [PENDIENTE: validar datos adicionales en producción y avisos en cada punto de captura].

La publicidad y las recomendaciones promocionales son opcionales bajo la propuesta de este documento. Su negativa no impide el servicio contratado. Podrás gestionar esa preferencia mediante [PENDIENTE: mecanismo].

## Plaza, comercios y proveedores

[PENDIENTE: describir qué datos recibe cada actor, para qué, y quién decide sobre ellos]. La afiliación al club no autoriza por sí misma a todos los comercios a consultar todo el historial del usuario.

El cobro a socios está cerrado, por lo que hoy no se envían datos de socios a proveedores de pago. La integración que se conserva enviaría correo y referencia de suscripción a Mercado Pago; a Stripe enviaría nombre, correo e identificador del usuario. Loyvanta conserva referencias, estados y fechas de suscripción; no se encontraron campos de tarjeta completa en el modelo revisado. [PENDIENTE: identificar entidades contratadas, enlaces vigentes a sus avisos, conservación y configuración de producción].

Las consultas del servicio se envían a Anthropic con el historial remitido y los resultados de las consultas autorizadas para responder. Se conserva localmente pregunta, respuesta, identificador de cuenta y registros de ejecución. [PENDIENTE: validar contrato, país, conservación del proveedor y aviso contextual antes de usar esta función con información personal].

Registrar proveedores de alojamiento, autenticación, mensajería y analítica, sus países y condiciones. Distinguir encargos de tratamiento de transferencias; completar destinatarios, propósitos y consentimiento cuando corresponda antes de publicar.

## Derechos y preferencias

Solicita acceso, rectificación, cancelación u oposición, limitación de uso o revocación del consentimiento en [PENDIENTE: canal]. Indica contacto, petición y datos involucrados; se verificará identidad o representación de forma proporcional. [PENDIENTE: incorporar procedimiento y plazos legales verificados]. La revocación no es retroactiva. La baja comercial y la solicitud de supresión se tramitan separadamente.

## Conservación, tecnologías y audiencia

[PENDIENTE: plazos por cuenta, movimientos, pagos, soporte, registros y respaldos; finalidad y criterio de conservación]. No prometer eliminación inmediata de todas las copias sin comprobar el proceso.

Los portales de miembro, comercio y plaza guardan la sesión en almacenamiento local del navegador; la superadministración utiliza almacenamiento de sesión por pestaña. En dispositivos nativos se utiliza el almacenamiento seguro del sistema para el token, y almacenamiento local para el perfil y la plaza recordada. Al cerrar sesión se debe comprobar la eliminación correspondiente. El permiso de ubicación se solicita para check-in. [PENDIENTE: contrastar inventario de cookies, SDK, permisos y tráfico del despliegue y de los proveedores de pago]. No extender una afirmación de ausencia de rastreo del formulario de demo a todo el producto.

[PENDIENTE: definir edad mínima y tratamiento de menores]. La versión para menores requiere una evaluación y textos específicos.

## Cambios

Las actualizaciones se comunicarán en [PENDIENTE: URL y mecanismo], con fecha y versión. Las nuevas finalidades que requieran consentimiento se presentarán separadamente.

Base de revisión: [LFPDPPP, artículos 14–16](https://www.diputados.gob.mx/LeyesBiblio/pdf/LFPDPPP.pdf). El inventario y las obligaciones operativas deben validarse antes de adoptar el aviso.
