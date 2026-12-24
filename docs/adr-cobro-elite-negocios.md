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

## API

`/retailer/elite` (locatario) y `/admin/elite` (administración de plaza):

- `GET /`: planes, precios, si se puede contratar y la suscripción actual.
- `POST /checkout` `{ plan, period, payerEmail }`: devuelve `{ url }` del pago en Mercado Pago.
- `POST /cancel`: cancela el pago pendiente o la renovación.

El local y la plaza salen siempre de la sesión, nunca del cuerpo de la petición.

## Casos que se atienden

- **Pago tardío** de una contratación reemplazada o cancelada: se reembolsa y se cancela en Mercado Pago.
- **Renovación rechazada:** tres días de gracia; después aparece como pago atrasado.
- **Cobro posterior a una cancelación:** se registra para revisión humana.
- **Aviso perdido:** el portal vuelve a consultar Mercado Pago al abrir la página cuando el pago está pendiente o la fecha ya pasó.

## Pendiente antes de activar

- Probar el alta anual (12 meses) y el resto del ciclo con usuarios de prueba de Mercado Pago.
- Definir la facturación (CFDI) de estos cobros; el sistema no la emite.
- Revisar los términos legales de la contratación.
