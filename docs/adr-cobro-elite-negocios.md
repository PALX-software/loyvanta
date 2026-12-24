# ADR: Cobro de Loyvanta Elite a locatarios y plazas

- Estado: implementado y **apagado** (diciembre de 2026). Se abre con `BUSINESS_BILLING=on`; los pasos están en [DEPLOYMENT.md](../DEPLOYMENT.md).
- Alcance: Plan Básico y Plan Pro por local; Plan Plaza por plaza. Los socios no pagan nada.

## Precios

Fuente: `server/src/lib/businessPlans.ts`. La página pública y los portales usan los mismos (lo comprueba `web/scripts/marketing-copy.test.mjs`).

| Plan | Mes | Mes con IVA | Año | Año con IVA |
|---|---|---|---|---|
| Básico | $290 | $336.40 | $2,760 | $3,201.60 |
| Pro | $590 | $684.40 | $5,640 | $6,542.40 |
| Plaza | $1,990 | $2,308.40 | $19,080 | $22,132.80 |

## Decisiones

1. **Solo Mercado Pago.** Acepta tarjeta y saldo, cobra en MXN y ya estaba integrado. Un segundo proveedor duplicaría estados y conciliación sin una necesidad conocida.
2. **Tabla propia, `BusinessSubscription`.** La tabla `Subscription` pertenece a los socios. Quien paga es un local (`storeId`) o la plaza (`storeId` nulo). Dos índices únicos parciales garantizan una sola suscripción abierta por local y por plaza.
3. **El estado sale de Mercado Pago, no del navegador ni del aviso.** Cada notificación firmada solo provoca una nueva lectura. Un plan queda activo cuando hay un cobro aprobado con el monto, la moneda y la periodicidad esperados.
4. **Cancelar detiene los cobros de inmediato y conserva lo pagado** hasta el fin del periodo.
5. **Cambiar de plan** es cancelar y contratar otro cuando termine el periodo pagado. No hay prorrateo.
6. **Al desactivar un local o suspender una plaza se detiene la renovación**, porque nadie de ahí podría entrar a cancelarla. Si Mercado Pago no responde, se avisa y queda en el registro. Reactivar no reanuda el cobro.
7. **La recompra y las visitas por día de la semana son del Plan Pro**, en el portal y en el Asistente (`hasProFeatures`). El límite solo aplica con los cobros abiertos: mientras estén apagados, todos los locales ven todo. Un local sin plan ve lo mismo que uno con Plan Básico. No se borra ningún dato: al contratar Plan Pro se ve la historia completa. El Plan Plaza no limita nada todavía.
8. **El correo del pagador se puede cambiar** antes de pagar: Mercado Pago rechaza el pago si no coincide con el de la cuenta que paga.

9. **Sin condiciones publicadas no se contrata.** Quien contrata marca una autorización expresa con el importe y la periodicidad; se guarda la versión de las condiciones y la fecha.
10. **Loyvanta registra facturas, no las emite.** Emitir CFDI exige un proveedor autorizado y el certificado del emisor. Con pocos clientes basta una lista de cobros por facturar y su folio. Si el volumen crece, un proveedor puede reemplazar el registro manual sin cambiar los datos.
11. **Los datos fiscales solo se piden cuando se puede contratar o ya hubo una contratación.** Cada local y cada plaza guarda los suyos, y solo los ven quien paga y la plataforma.

## Cobros y facturas

`BusinessPayment` guarda un renglón por cobro, leído de Mercado Pago con cada aviso, al consultar un plan por renovar y al cancelar. El aviso `payment` y «Comprobar cobros en Mercado Pago» encuentran devoluciones, contracargos y cobros que no se avisaron. Un contracargo (`charged_back`) termina el plan de inmediato, detiene la suscripción en Mercado Pago y se muestra a quien paga; una mediación abierta no. Se puede contratar de nuevo. Al registrar un folio se vuelve a leer el cobro: si ya no está aprobado, no se factura. Si la factura ya se había emitido, su folio se registra en «Devueltos y contracargos» para corregirla. Corregir un folio conserva el anterior, y nadie puede pisar el que otra persona acaba de registrar. Un folio pertenece a un solo cobro, salvo el de una factura global. La acción queda en la bitácora de superadministración.

El sistema muestra subtotal e IVA de 16 %, sin retenciones: contabilidad debe confirmar si proceden cuando el cliente es persona moral.

## Aviso de renovación

El artículo 76 Bis de la LFPC pide avisar con cinco días naturales. Una tarea diaria (`POST /jobs/renewal-notices`, con `JOBS_SECRET`) avisa desde siete días antes, para tener margen si un envío falla.

- Antes de avisar se vuelve a leer la suscripción en Mercado Pago: no se avisa lo que ya se canceló, y la fecha es la del próximo cobro (`nextChargeAt`), que puede no coincidir con el fin del plan. También se releen las que tienen la fecha vencida, por si se perdió el aviso de su último cobro.
- Cada ejecución deja de empezar envíos a los 25 s, porque Cloud Run corta a los 60. Si algo falla o falta, responde 500 y la tarea se reintenta.
- El correo va a quien puede cancelar: la cuenta del local o la administración de la plaza.
- `BusinessRenewalNotice` guarda la constancia: importe, fecha del cobro, destinatarios y hora de envío. Cada renovación se avisa una vez, aunque la tarea se repita o Mercado Pago mueva la fecha unos días. Si el proceso se cae justo después de entregar el correo, puede repetirse: es preferible a no avisar.
- El correo sale por SMTP, sin depender de un proveedor. Sin configurar no se envía nada, y la API de producción no arranca con los cobros encendidos.
- Que el servidor SMTP acepte un correo no asegura que llegue: los rebotes se revisan en el buzón remitente.
- La plataforma ve las próximas renovaciones en «Facturación», cuáles se avisaron a tiempo, y puede enviar las pendientes. El sistema no detiene un cobro que no se avisó: decide una persona.

## API

`/retailer/elite` (locatario) y `/admin/elite` (administración de plaza):

- `GET /`: planes, precios, si se puede contratar y la suscripción actual.
- `POST /checkout` `{ plan, period, payerEmail, acceptedTerms }`: devuelve `{ url }` del pago en Mercado Pago.
- `POST /cancel`: cancela el pago pendiente o la renovación.
- `GET /billing` y `PUT /billing/profile`: datos fiscales y cobros con su factura.

Plataforma: `GET /superadmin/billing/payments?filter=pending|invoiced|refunded` y `POST /superadmin/billing/payments/:id/invoice` `{ uuid, taxId, otherTaxId, previousUuid, refunded }` y `POST /superadmin/billing/check`.

El local y la plaza salen siempre de la sesión, nunca del cuerpo de la petición.

## Casos que se atienden

- **Pago tardío** de una contratación reemplazada o cancelada: se reembolsa y se cancela en Mercado Pago.
- **Renovación rechazada:** tres días de gracia; después aparece como pago atrasado.
- **Cobro posterior a una cancelación:** se registra para revisión humana.
- **Aviso perdido:** el portal vuelve a consultar Mercado Pago al abrir la página cuando el pago está pendiente o la fecha ya pasó.

## Pendiente antes de activar

- Probar el alta anual (12 meses) y el resto del ciclo con usuarios de prueba de Mercado Pago.
- Elegir el servicio de correo, configurarlo y crear la tarea diaria de los avisos de renovación.
- Resolver las decisiones de [las condiciones de contratación](legal/16_CONDICIONES_ELITE_NEGOCIOS.md) y publicarlas.
- Confirmar con contabilidad las retenciones y los plazos de factura.
- Incluir los datos fiscales en el Aviso de privacidad.
