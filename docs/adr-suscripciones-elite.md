# ADR: Suscripciones Elite con Mercado Pago y Stripe

- Estado: sustituido en parte (23 de diciembre de 2026). Los socios ya no pagan: Elite nombra los planes de locatarios y plazas. El cobro a socios está cerrado en `server/src/lib/memberBilling.ts` y esta integración queda como base para cobrar a locatarios y plazas, con otros precios. Al reutilizarla hay que cambiar la página de regreso (`/miembro/dashboard/elite`), que ya no existe.
- Alcance: membresía Loyvanta Elite para miembros ($230.84 MXN al mes, IVA incluido: $199 + 16 % de IVA)

## Contexto

Elite se cobraba solo con Stripe. El estado vivía en columnas de `User`
(`subscriptionStatus`, `stripeSubscriptionId`, `subscriptionRenewsAt`,
`subscriptionCancelAtPeriodEnd`), y esas columnas deciden el 2x en puntos (`lib/elite.ts`).

Decisiones del titular:

1. Elite acepta **Mercado Pago (predeterminado) y Stripe**.
2. Un miembro tiene **una sola suscripción activa**, sin importar el proveedor.
3. Al cancelar, Elite **sigue hasta el fin del periodo pagado**.
4. Precios en MXN.

## Decisión

### Modelo de datos

Tabla nueva `Subscription`: `userId`, `provider` (`STRIPE` | `MERCADOPAGO`),
`providerSubscriptionId` (único por proveedor), `providerCheckoutId`, `checkoutUrl`,
`status` (`PENDING` | `ACTIVE` | `PAST_DUE` | `CANCELED`), `currentPeriodEnd`,
`cancelAtPeriodEnd`, `createdAt` y `updatedAt`. Los valores se validan con `CHECK` en SQL.

- **Garantía en la base de datos:** el índice único parcial
  `Subscription_one_open_per_user` sobre `userId` donde `status IN ('PENDING','ACTIVE')`.
  Dos checkouts simultáneos (del mismo proveedor o de proveedores distintos) no pueden
  dejar dos suscripciones abiertas: el segundo `INSERT` falla y la API responde 409.
  Prisma no modela índices parciales; el índice vive solo en la migración.
- **Estado efectivo de Elite:** las columnas de `User` se conservan y siguen decidiendo el
  2x, así el abono de puntos no cambia. Las escribe la suscripción **actual** del miembro
  (la abierta, o la última cerrada si no hay otra abierta), siempre a través de una sola
  función, `writeUserElite` (`lib/subscriptions.ts`). Con la fila del miembro bloqueada,
  esa función rechaza el cambio si:
  - hay una suscripción abierta (`PENDING` o `ACTIVE`) de otro proveedor, o de otra fila
    en el caso de Mercado Pago;
  - es un cambio de Stripe sobre una suscripción que no es `User.stripeSubscriptionId`
    (también cuando es `null`, por ejemplo después de cambiar a Mercado Pago). Solo puede
    reclamar al miembro una suscripción que Stripe reporta viva, o la que cierra su propio
    checkout pendiente de Stripe.

  Así, un `checkout.session.completed` tardío o un `/confirm` con una sesión vieja no
  quitan Elite a quien paga con Mercado Pago.
- **Regla de Elite (`lib/elite.ts`):** `ACTIVE` y con fecha de fin pagada
  (`subscriptionRenewsAt`). Con cancelación pendiente, hasta esa fecha. Sin cancelación,
  hasta esa fecha más 3 días de gracia para el cobro de renovación. Si nunca se confirma la
  renovación (webhooks perdidos, proveedor caído), el 2x termina ahí y no dura para siempre.
  `points.ts`, la cartera, el asistente y `GET /member/elite` usan la misma regla.
- **Datos existentes:** la migración copia cada `stripeSubscriptionId` de `User` a
  `Subscription` con su estado. El flujo de Stripe sigue igual y, después de cada cambio,
  refleja el estado en `Subscription` (`mirrorStripeUser`).
- Las filas no se borran: un checkout fallido o abandonado se cierra con `CANCELED`. El rol
  de la API solo tiene `SELECT`, `INSERT` y `UPDATE` sobre la tabla.

### Checkout (`POST /member/elite/checkout`, `provider` opcional)

1. Se cierran las cancelaciones cuyo periodo ya terminó.
2. Si hay una suscripción abierta:
   - si está activa, responde 409 (`ELITE_ACTIVE` o `ELITE_CANCEL_PENDING`);
   - si es un pago pendiente de menos de 1 hora, responde 409 `ELITE_CHECKOUT_PENDING` con
     el enlace para terminarlo. Excepción: un pendiente de Stripe con Stripe pedido
     reutiliza la sesión abierta, como ya hacía el flujo de Stripe;
   - si el pendiente es más antiguo, o el miembro eligió «Elegir otra forma de pago»
     (`replacePending: true`), primero se cierra en el proveedor: la preapproval se
     cancela, o la sesión de Stripe se expira. Si resulta que ya se pagó, se activa y se
     responde 409.
   - `GET /member/elite` no devuelve `pendingCheckout` de más de 1 hora. Las sesiones de
     Stripe se crean con `expires_at` de 1 hora, y cada intento lleva su propia clave de
     idempotencia (incluye el id de la fila pendiente), así que Stripe no repite una sesión
     ya expirada.
3. Las suscripciones de Mercado Pago con pagos vencidos (`PAST_DUE`) se cancelan para
   que dejen de reintentar el cobro.
4. Para Mercado Pago, se pregunta a Stripe (no a las filas locales) si queda algo
   cobrando. Si hay una suscripción viva, se sincroniza y se rechaza el checkout. Si una
   está vencida (`past_due`), se cancela. También se expiran las sesiones de Checkout
   abiertas del cliente, para que no se puedan pagar después del cambio. Si no queda nada
   cobrando, se desvincula `stripeSubscriptionId` para que eventos tardíos de Stripe no
   toquen al miembro.
5. Se reserva el lugar con una fila `PENDING` (índice parcial). Después se crea la
   preapproval en Mercado Pago o la sesión de Stripe.

Antes de devolver el enlace de pago, la API exige `https` y un host permitido:
`www.mercadopago.com.mx`, `mercadopago.com.mx`, `*.mercadopago.com` o `checkout.stripe.com`.
Si no, cierra el pendiente y responde 502 con un mensaje genérico. En sandbox hay que
confirmar que el `init_point` de la preapproval use uno de esos hosts.

`POST /member/elite/checkout` admite 5 intentos cada 10 minutos por miembro
(`ELITE_CHECKOUT_MAX_PER_WINDOW`). Cancelar, reanudar y confirmar el regreso de Stripe
(`/member/elite/cancel`, `/resume`, `/confirm` y sus equivalentes en `/subscription`)
comparten un límite de 10 llamadas cada 10 minutos por miembro
(`ELITE_MANAGE_MAX_PER_WINDOW`).

Si Stripe completa un pago mientras el miembro tiene Mercado Pago abierto (carrera
improbable), `syncCheckoutSubscription` decide así:

- si Mercado Pago solo está `PENDING`, se relee: si no se ha cobrado, se conserva Stripe y
  el pendiente se cancela en Mercado Pago y se cierra;
- si Mercado Pago está activo (o se acaba de cobrar), el de Stripe es el duplicado: se
  reembolsa el cargo y se cancela la suscripción de Stripe.

### Mercado Pago

- API de Suscripciones (`/preapproval`) con `fetch` y sin SDK. La preapproval se crea con
  `reason`, `external_reference` = id de nuestra fila, `payer_email`, `back_url`,
  `status: pending` y `auto_recurring` (1 mes, 230.84, `MXN`). El encabezado
  `X-Idempotency-Key` usa nuestro id. La respuesta trae `init_point`, el enlace de pago.
- **Nunca se confía en el webhook:** solo se usa el id para releer la preapproval, o el
  `authorized_payment` y después su preapproval, desde la API de Mercado Pago. Para dar
  Elite se exige:
  - `external_reference` igual a nuestra fila;
  - los términos exactos de Elite (1 mes, $230.84, MXN); una preapproval con
    otro monto, incluido el precio anterior sin IVA (199), no da Elite (ver «Suscripciones
    a otro monto»);
  - `status = authorized`;
  - al menos un cobro aprobado (`summarized.charged_quantity ≥ 1`, o un pago autorizado
    aprobado releído).
- **Fin del periodo pagado:** `next_payment_date`, con tope de un mes después del último
  cobro aprobado. Nunca retrocede. La gracia se suma una sola vez: la fila sigue `ACTIVE`
  hasta esa fecha más 3 días, para que una renovación cobrada a tiempo no deje un hueco
  sin Elite. Si pasa la gracia sin un cobro nuevo, la fila pasa a `PAST_DUE` (sin Elite).
  Así, sin un cobro nuevo, Elite dura como máximo un mes y 3 días después del último cobro
  aprobado.
  `GET /member/elite` relee Mercado Pago cuando el pago está pendiente o la fecha ya pasó,
  como máximo una vez cada 30 segundos por miembro.
- **Firma del webhook:** el encabezado `x-signature` (`ts`, `v1`) debe ser un
  HMAC-SHA256 con `MERCADOPAGO_WEBHOOK_SECRET` sobre
  `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`. Si `data.id` es alfanumérico, va en
  minúsculas. La comparación es de tiempo constante. Se rechaza un `ts` desfasado más de
  5 minutos (en el pasado o en el futuro). Un `data.id` del cuerpo distinto al de la URL
  se rechaza con 400.
  - **Pendiente de verificar en sandbox:** la ventana de 5 minutos se mantiene. Antes de
    producción hay que confirmar con notificaciones reales de sandbox que el `ts` llega en
    segundos (o milisegundos) y que los reintentos de Mercado Pago llegan con una firma
    nueva. Si un reintento conservara el `ts` original, se rechazaría pasados 5 minutos y
    habría que ampliar la ventana.
- **Respuestas del webhook:** firma inválida → 401, sin cambios. Id desconocido, tipo no
  manejado o preapproval ajena → 200, ignorado. Mercado Pago o la base no disponibles →
  500, para que Mercado Pago reintente.
- **Idempotencia y concurrencia:** ninguna llamada a Mercado Pago (ni a Stripe) ocurre con
  una transacción abierta. Cada sincronización lee la fila, consulta Mercado Pago y después
  bloquea la fila (`SELECT … FOR UPDATE`). Solo escribe el estado absoluto si la fila sigue
  igual que cuando se consultó; si cambió, vuelve a consultar (hasta 3 veces). Después de
  eso responde «busy» y el webhook contesta 500 para que Mercado Pago reintente. Las
  entregas repetidas o simultáneas producen el mismo resultado. Un reenvío dentro de los
  5 minutos solo vuelve a sincronizar; después se rechaza por `ts`.
- **Cobro sin Elite:** si llega un pago aprobado de una fila que cerramos sin haber dado
  Elite (por ejemplo, un enlace viejo pagado después de reemplazar el checkout), la
  preapproval se cancela otra vez. El pago se reembolsa con
  `POST /v1/payments/{id}/refunds` y la clave de idempotencia `elite-refund:<id>`. Un
  cobro de una suscripción que sí dio Elite (por ejemplo, después de la cancelación del
  miembro) nunca se reembolsa solo: queda en el log de errores, con ids, para revisión
  manual.

### Suscripciones a otro monto (Mercado Pago y Stripe)

Una suscripción nuestra que no cobra exactamente Elite (1 mes, $230.84 MXN, un solo
concepto), por ejemplo una de sandbox creada al precio anterior de $199, nunca da Elite ni
se deja cobrando. Decisión, igual en los dos proveedores:

- **Nunca dio Elite** (checkout pendiente, o cerrado sin periodo pagado): se cancela de
  inmediato en el proveedor y sus cobros se reembolsan.
  - Mercado Pago: la preapproval (con nuestro `external_reference`) se cancela si está
    `authorized`, `pending` o `paused`; la fila pasa a `CANCELED`. El cobro aprobado se
    reembolsa con la lógica de «Cobro sin Elite» (clave `elite-refund:<id>`, rechazo
    definitivo → log y cancelación, error transitorio → 500 sin cancelar para que Mercado
    Pago reintente). Si ya estaba cancelada con cobros, queda en el log de revisión.
  - Stripe: se reembolsa el pago de la última factura pagada (clave
    `elite-price-refund:<factura>`; un cargo ya reembolsado cuenta como hecho), se cancela
    la suscripción y se anula su factura abierta. Un error de Stripe responde 500 antes de
    cancelar y Stripe reenvía el evento. Se aplica en `checkout.session.completed`,
    `/confirm`, `customer.subscription.updated/deleted`, `GET /member/elite` y al iniciar un
    checkout.
- **Ya dio Elite** (fila `ACTIVE` con periodo pagado en Mercado Pago, o la suscripción actual
  del miembro con Elite activo en Stripe): se conserva el periodo ya pagado, nunca se
  reembolsa y deja de cobrar. En Mercado Pago la preapproval se cancela ya (Mercado Pago no
  tiene cancelación al fin del periodo) y la fila queda `ACTIVE` con `cancelAtPeriodEnd`.
  En Stripe se marca `cancel_at_period_end` (el equivalente directo); no se puede reanudar
  (409 `ELITE_OLD_PRICE`) y un checkout nuevo espera al fin del periodo.
- Una suscripción con los términos correctos nunca se cancela ni pierde Elite por esta regla.
- Checkout de Stripe: una sesión abierta del miembro solo se reutiliza si sus `line_items`
  (expandidos) cobran exactamente Elite; cualquier otra se expira antes de crear una nueva
  (si no se puede expirar, 503). La clave de idempotencia de la creación incluye
  `ELITE_TOTAL_CENTS`, así que un cambio de precio nunca repite una sesión al monto anterior.

### Cancelación al fin del periodo (`POST /member/elite/cancel`)

- **Stripe:** `cancel_at_period_end = true`, como antes. Se puede reanudar con
  `POST /member/elite/resume`.
- **Mercado Pago** no tiene «cancelar al fin del periodo»: su cancelación es inmediata y
  definitiva. Por eso:
  1. Se relee la preapproval para fijar `currentPeriodEnd` con el último cobro.
  2. Se cancela en Mercado Pago (`PUT /preapproval/{id}` con `status: cancelled`). Desde
     ese momento no hay más cargos.
  3. En nuestra base queda `ACTIVE` con `cancelAtPeriodEnd = true`. Elite y el 2x siguen
     hasta `currentPeriodEnd`. Después, `isEliteNow` deja de darlo, aunque no llegue
     ningún webhook. En la siguiente lectura o checkout, la fila pasa a `CANCELED`.
  4. No se puede reanudar: el miembro se suscribe de nuevo cuando termina el periodo.
     Mientras tanto, el checkout responde 409 `ELITE_CANCEL_PENDING`.
- Una cancelación o pausa hecha desde Mercado Pago, sin pasar por Loyvanta, recibe el
  mismo trato: Elite sigue hasta el fin del periodo pagado.

### Pausa y reanudación desde el panel de Mercado Pago

El miembro puede pausar o cancelar la suscripción desde su cuenta de Mercado Pago, sin pasar
por Loyvanta. Loyvanta no ofrece pausa.

- **Pausa (`paused`):** se trata igual que una cancelación hecha en Mercado Pago. La fila
  queda `ACTIVE` con `cancelAtPeriodEnd = true` hasta `currentPeriodEnd`. Después pasa a
  `CANCELED`. Mientras dure la pausa no hay cobros.
- **Reanudación desde Mercado Pago (`paused` → `authorized`):** como la fila ya está
  marcada para terminar (`cancelAtPeriodEnd`), una preapproval autorizada de esa fila se
  considera cerrada. La API la cancela otra vez en Mercado Pago para que no cobre sin dar
  Elite. El miembro ve Elite hasta el fin del periodo pagado y después puede suscribirse
  de nuevo desde Loyvanta. Si Mercado Pago llegara a cobrar antes de que se cancele, ese
  cobro queda en el log para revisión manual (no se reembolsa solo, porque la fila sí dio
  Elite).
- En la interfaz se explica que con Mercado Pago la cancelación es definitiva y que
  después se puede suscribir de nuevo. No se promete pausar ni reanudar.

### API

- `GET /member/elite`: estado, proveedor, `canResume`, `pendingCheckout` (solo si tiene
  menos de 1 hora y su enlace es de un host permitido), proveedores configurados y
  `defaultProvider: "mercadopago"`.
- `POST /member/elite/checkout` (`provider`, `replacePending` opcionales),
  `POST /member/elite/cancel`, `POST /member/elite/resume` y `GET /member/elite/confirm`
  (regreso de Stripe).
- Todas las rutas son solo para el rol miembro y operan sobre su propia cuenta.
- `/subscription/*` (solo Stripe) se mantiene por compatibilidad con clientes anteriores.
  `/subscription/checkout` pasa por la misma reserva de lugar.

## Consecuencias y riesgos

- Sin webhooks, Elite termina como máximo 3 días después de la fecha de fin pagada, con
  cualquier proveedor. Un trabajo programado de conciliación queda como mejora. Para
  Stripe, `GET /member/elite` relee la suscripción cuando la fecha ya pasó y no hay
  cancelación pendiente (como máximo una vez cada 30 segundos por miembro).
- **Reintentos de cobro y gracia, por proveedor:**
  - Mercado Pago: la renovación se espera en la fecha de fin; si no hay cobro aprobado,
    Elite sigue 3 días más (la gracia) y después la fila pasa a `PAST_DUE`.
  - Stripe: al renovar, Stripe adelanta `current_period_end` al nuevo periodo antes de
    cobrarlo. Si el cobro falla, la suscripción pasa a `past_due` (local `PAST_DUE`) y
    Elite termina en ese momento, sin gracia: dar 3 días más sobre una fecha que ya es la
    del periodo siguiente equivaldría a un mes gratis. Stripe reintenta el cobro según su
    configuración de reintentos («Smart Retries»); si un reintento se cobra,
    `customer.subscription.updated` devuelve la suscripción a `active` y Elite vuelve.
    Si Stripe agota los reintentos, la cancela (`customer.subscription.deleted`).
  - En ambos casos, la gracia de 3 días solo cubre una renovación que todavía no se
    confirma; nunca se suma dos veces.
- Mercado Pago no permite reanudar una cancelación.
- Si Mercado Pago autoriza una preapproval que ya cerramos (carrera), se cancela de nuevo.
  Si la fila nunca dio Elite, el pago se reembolsa; si sí lo dio, se revisa a mano. El
  reembolso se pide con la notificación del pago autorizado o con la de la preapproval
  (autorizada y con `charged_quantity ≥ 1`): en ese caso se busca el último pago
  autorizado aprobado de la preapproval (`GET /authorized_payments/search`). La clave de
  idempotencia es siempre `elite-refund:{paymentId}`, así que nunca se reembolsa dos veces.
  Solo se usa el id de la notificación cuando ese pago está aprobado; la notificación de un
  pago rechazado (un reintento de cobro) también busca el último pago aprobado.
  Si no se encuentra el pago, se registra un error con solo los ids para revisión manual.
  - El reembolso se pide antes de cancelar la preapproval en Mercado Pago: si falla, la
    preapproval sigue autorizada y el reintento de la notificación vuelve a evaluarla.
  - La búsqueda de pagos lee solo la primera página de resultados (sin paginación): una
    preapproval de Elite que cerramos tiene muy pocos cobros. Si hay más de un pago
    aprobado, se reembolsa el más reciente y los anteriores se registran (solo ids) para
    revisión manual.
  - Si la preapproval ya está cancelada en Mercado Pago pero tiene cobros
    (`charged_quantity ≥ 1`) y la fila nunca dio Elite, no se reembolsa automáticamente:
    se registra un error con solo los ids para verificar a mano el reembolso.
- «Un mes después» del último cobro conserva el día del mes y, si el mes siguiente no lo
  tiene, usa su último día (31 de enero → 28 o 29 de febrero).
- Los límites por miembro (sincronización y checkout) viven en memoria por instancia,
  como los de inicio de sesión.
- Precio: por decisión del titular, Elite cuesta $199 MXN más IVA (16 %) al mes, es decir,
  $230.84 MXN en total. Como se vende a consumidores, la interfaz muestra el total con IVA
  como precio principal (LFPC, art. 7 Bis): «$230.84 MXN al mes, IVA incluido», con el
  desglose «($199 + IVA)». Nunca se muestra «$199» solo como precio del miembro.
- El precio vive en un solo lugar, `server/src/lib/elitePrice.ts`, y se calcula en centavos
  enteros (19,900 × 116 / 100 = 23,084). Mercado Pago cobra `transaction_amount` 230.84 y
  Stripe `unit_amount` 23084 (precio en línea con `price_data`, sin Price del panel).
  `GET /member/elite` y `GET /subscription` devuelven `priceMxn` (total con IVA),
  `priceBaseMxn` (199) e `ivaRate` (0.16); el portal y la app muestran lo que devuelve la API.
  El aviso del inicio del miembro y el correo de Elite llevan el texto fijo, y
  `web/scripts/marketing-copy.test.mjs` comprueba que coincide con el servidor.
