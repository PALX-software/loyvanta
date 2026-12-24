# Condiciones de Loyvanta Elite

**No usar ni publicar.** El titular decidió que los socios no pagan nada: Elite es el nombre de los planes de locatarios y plazas, que se rigen por el [contrato comercial](04_CONTRATO_COMERCIAL.md) y la [orden de servicio](05_ORDEN_SERVICIO.md). La API ya no acepta pagos de socios. Este borrador se conserva solo como antecedente.

**Borrador 0.2 para revisión; no publicado ni incorporado todavía al checkout.** Describe la implementación de `c63e1e9`. No sustituye los contratos de plazas o comercios.

## Servicio y precio

JOSE LUIS PALILLERO HUERTA presta la membresía opcional Loyvanta Elite. El precio configurado es **$230.84 MXN mensuales, IVA incluido** ($199.00 más $31.84 de IVA). La membresía se renueva mensualmente hasta su cancelación. La disponibilidad del medio de pago depende de la configuración: Mercado Pago o Stripe.

Elite duplica los puntos de compras registradas en comercios participantes mientras el beneficio está vigente. No duplica check-ins ni añade por sí misma beneficios exclusivos a Silver, Gold o Platinum. No incluye servicios de estacionamiento, salas especiales o resultados comerciales garantizados.

El beneficio se activa cuando se confirma el pago según el proveedor; abrir o regresar del checkout no acredita por sí solo una compra. El límite de una suscripción abierta se aplica a la cuenta del miembro en su plaza; el código no impone un límite global por correo entre plazas. No se anuncia Elite como membresía que cubre todas las plazas. Los casos de pago en curso requieren conciliación.

## Cancelación y continuidad

Desde la sección Elite del portal del miembro se puede cancelar la renovación. Una vez confirmada, se conserva el beneficio hasta el fin del periodo pagado mostrado en la cuenta. La cancelación no solicita por sí sola un reembolso de ese periodo ni elimina la cuenta básica.

En Stripe puede reanudarse una cancelación pendiente antes del cierre del periodo cuando la cuenta lo permita. En Mercado Pago la cancelación es definitiva para esa suscripción; terminado el periodo se puede contratar de nuevo. Cada autorización nueva debe mostrar precio y condiciones vigentes.

Si el proceso falla, no presentar la cancelación como confirmada: mostrar el error y ofrecer soporte en hola@loyvanta.com.mx. [PENDIENTE: comprobar recepción, asignación y tiempos de atención]. Los cargos duplicados, improcedentes o posteriores a una baja efectiva deben investigarse y resolverse conforme a los derechos aplicables; no existe una exclusión absoluta de devoluciones.

## Información y consentimiento antes del cobro

La pantalla deberá presentar el total, periodicidad, renovación, fecha de cobro disponible y forma de cancelación, y conservar autorización expresa vinculada a la versión de condiciones. Propuesta de texto separado, sin casilla preseleccionada: «Autorizo el cobro de $230.84 MXN cada mes por Loyvanta Elite, con renovación automática hasta que cancele. Conozco cómo cancelar y que conservaré el beneficio hasta el fin del periodo pagado».

La renovación automática requiere aviso con al menos cinco días naturales de anticipación y posibilidad de cancelación sin penalización en relaciones de consumo. Debe existir cancelación inmediata conforme al artículo 76 Bis. [Decreto oficial](https://www.diputados.gob.mx/LeyesBiblio/ref/lfpc/LFPC_ref33_12dic25.pdf).

**Pendiente de implementación/verificación:** no se encontró evidencia local de versión legal aceptada en checkout ni de un servicio de avisos previos a la renovación. Un proveedor podría ofrecer avisos configurables, pero eso requiere evidencia de configuración y entrega. Este borrador no declara resueltos esos puntos.

## Contacto, datos y cambios

Domicilio actualmente documentado: Calle 30 número 19, Col. Zona Cementos Atoyac, C.P. 72023, Puebla, Puebla. Contacto: hola@loyvanta.com.mx. Confirmar vigencia operativa. Los tratamientos de datos se describen en el [borrador de privacidad de la aplicación](02_AVISO_PRIVACIDAD.md); no basta el aviso de solicitudes de demo.

Las modificaciones de precio se comunicarán previamente, sin alterar periodos ya pagados, respetando la contratación y las normas aplicables. Estos términos no limitan derechos irrenunciables ni obligan a acudir a un foro que los restrinja.

Evidencia: `server/src/lib/elitePrice.ts`, `server/src/routes/memberElite.ts`, `server/src/lib/elite.ts`, `web/app/miembro/dashboard/elite/page.tsx` (página retirada; ver `c63e1e9`) y `docs/adr-suscripciones-elite.md`.
