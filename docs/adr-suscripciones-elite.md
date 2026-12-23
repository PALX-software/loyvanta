# ADR: Suscripciones Elite con Mercado Pago y Stripe

- Estado: aceptado (23 de diciembre de 2026)
- Alcance: membresía Loyvanta Elite para miembros ($199 MXN al mes)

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
  (la abierta, o la última cerrada si no hay otra abierta).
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
   - si el pendiente es más antiguo, primero se cierra en el proveedor: la preapproval se
     cancela, o la sesión de Stripe se expira. Si resulta que ya se pagó, se activa y se
     responde 409.
3. Las suscripciones de Mercado Pago con pagos vencidos (`PAST_DUE`) se cancelan para
   que dejen de reintentar el cobro.
4. Para Mercado Pago, se pregunta a Stripe (no a las filas locales) si queda algo
   cobrando. Si hay una suscripción viva, se sincroniza y se rechaza el checkout. Si una
   está vencida (`past_due`), se cancela. Si no queda nada cobrando, se desvincula
   `stripeSubscriptionId` para que eventos tardíos de Stripe no toquen al miembro.
5. Se reserva el lugar con una fila `PENDING` (índice parcial). Después se crea la
   preapproval en Mercado Pago o la sesión de Stripe.

Si Stripe completa un pago mientras el miembro tiene Mercado Pago abierto (carrera
improbable), `syncCheckoutSubscription` lo trata como duplicado: reembolsa el cargo y
cancela la suscripción de Stripe.

### Mercado Pago

- API de Suscripciones (`/preapproval`) con `fetch` y sin SDK. La preapproval se crea con
  `reason`, `external_reference` = id de nuestra fila, `payer_email`, `back_url`,
  `status: pending` y `auto_recurring` (1 mes, 199, `MXN`). El encabezado
  `X-Idempotency-Key` usa nuestro id. La respuesta trae `init_point`, el enlace de pago.
- **Nunca se confía en el webhook:** solo se usa el id para releer la preapproval, o el
  `authorized_payment` y después su preapproval, desde la API de Mercado Pago. Para dar
  Elite se exige:
  - `external_reference` igual a nuestra fila;
  - los términos exactos de Elite (1 mes, $199, MXN);
  - `status = authorized`;
  - al menos un cobro aprobado (`summarized.charged_quantity ≥ 1`, o un pago autorizado
    aprobado releído).
- **Fin del periodo pagado:** `next_payment_date`, con tope de un mes y 3 días después
  del último cobro aprobado. Nunca retrocede. Si el periodo vence sin un cobro nuevo, la
  fila pasa a `PAST_DUE` (sin Elite). `GET /member/elite` relee Mercado Pago cuando el
  pago está pendiente o la fecha ya pasó.
- **Firma del webhook:** el encabezado `x-signature` (`ts`, `v1`) debe ser un
  HMAC-SHA256 con `MERCADOPAGO_WEBHOOK_SECRET` sobre
  `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`. Si `data.id` es alfanumérico, va en
  minúsculas. La comparación es de tiempo constante. Se rechaza un `ts` desfasado más de
  5 minutos (en el pasado o en el futuro). Un `data.id` del cuerpo distinto al de la URL
  se rechaza con 400.
- **Respuestas del webhook:** firma inválida → 401, sin cambios. Id desconocido, tipo no
  manejado o preapproval ajena → 200, ignorado. Mercado Pago o la base no disponibles →
  500, para que Mercado Pago reintente.
- **Idempotencia y concurrencia:** cada sincronización bloquea la fila
  (`SELECT … FOR UPDATE`), relee Mercado Pago dentro del bloqueo y escribe un estado
  absoluto. Las entregas repetidas o simultáneas producen el mismo resultado. Un reenvío
  dentro de los 5 minutos solo vuelve a sincronizar; después se rechaza por `ts`.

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

### API

- `GET /member/elite`: estado, proveedor, `canResume`, `pendingCheckout`, proveedores
  configurados y `defaultProvider: "mercadopago"`.
- `POST /member/elite/checkout`, `POST /member/elite/cancel`, `POST /member/elite/resume`
  y `GET /member/elite/confirm` (regreso de Stripe).
- Todas las rutas son solo para el rol miembro y operan sobre su propia cuenta.
- `/subscription/*` (solo Stripe) se mantiene por compatibilidad con clientes anteriores.
  `/subscription/checkout` pasa por la misma reserva de lugar.

## Consecuencias y riesgos

- Mientras no llegue un webhook, una suscripción de Mercado Pago con pagos fallidos
  conserva Elite hasta que alguien consulte `GET /member/elite`, igual que pasa hoy con
  Stripe. Un trabajo programado de conciliación queda como mejora.
- Mercado Pago no permite reanudar una cancelación.
- Si Mercado Pago autoriza una preapproval que ya cerramos (carrera), se cancela de
  nuevo y se registra en el log. Un posible reembolso se revisa a mano.
- Antes de producción se debe confirmar con el área fiscal si $199 MXN incluye IVA. En
  el código y la documentación no hay evidencia de que lo incluya, así que la interfaz
  solo dice «$199 MXN al mes».
