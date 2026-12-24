# Probar el cobro de Loyvanta Elite con Mercado Pago

La prueba usa cuentas y dinero ficticios, en una computadora y con una base local. **No toca producción ni `loyvanta dev`.** Hay que terminarla antes de activar los cobros.

## 1. Preparar las cuentas (José Luis)

1. Entra a [Tus integraciones](https://www.mercadopago.com.mx/developers/panel/app) y abre o crea la aplicación de Loyvanta.
2. En **Cuentas de prueba**, crea dos cuentas de **México**: una de vendedor y una de comprador, esta con saldo ficticio. El país no se puede cambiar después.
3. En una ventana privada, inicia sesión con el **vendedor de prueba**. Si pide un código, usa el de 6 dígitos que aparece en los datos de esa cuenta.
4. Con esa sesión, crea una aplicación y copia su Access Token de producción. Es de una cuenta ficticia, así que no mueve dinero real. **No uses el token de tu cuenta real.**

La documentación no detalla el paso 4 para suscripciones. Si el panel del vendedor de prueba no lo permite, usa las credenciales de prueba de la aplicación y anótalo en el resultado.

## 2. Levantar Loyvanta en local

**Antes de migrar o sembrar**, comprueba en `server/.env` que `DATABASE_URL` apunta a `localhost:5432/loyvanta` y `CLIENT_URL` a `http://localhost:3000`. Si no, detente: el seed borra todos los datos.

**Antes de encender los cobros**, comprueba de quién es el token. Pégalo cuando se pida; no queda en el historial:

```bash
read -rs MP_TOKEN
curl -s -H "Authorization: Bearer $MP_TOKEN" https://api.mercadopago.com/users/me
unset MP_TOKEN
```

El `id` debe ser el User ID del vendedor de prueba. Si es otro, no sigas: harías cobros reales.

Sigue los pasos de desarrollo local del [README](../../README.md) y agrega a `server/.env`, que nunca se sube al repositorio:

```
MERCADOPAGO_ACCESS_TOKEN="<token del vendedor de prueba>"
MERCADOPAGO_WEBHOOK_SECRET="<clave secreta de los webhooks, o 16 caracteres cualquiera si no los pruebas>"
BUSINESS_BILLING="on"
BUSINESS_TERMS_VERSION="prueba"
BUSINESS_TERMS_URL="https://example.com/condiciones-de-prueba"
```

Reinicia la API después de cambiar el archivo. Las cuentas demo y el código TOTP de la superadministración están en el README.

Los webhooks necesitan una dirección pública con HTTPS. Sin ella se puede probar casi todo: al abrir «Loyvanta Elite» con un pago pendiente, el sistema pregunta directamente a Mercado Pago (como máximo cada 30 segundos). Para probar los avisos, publica el puerto 4000 con un túnel temporal, configura `<túnel>/webhooks/mercadopago` en la aplicación del vendedor de prueba con los eventos `subscription_preapproval`, `subscription_authorized_payment`, `payment` y el de contracargos, y cierra el túnel al terminar. Si Mercado Pago rechaza `localhost` como página de regreso, haz lo mismo con la web y ajusta `CLIENT_URL`.

## 3. Casos

Paga en otra ventana privada con la sesión del **comprador de prueba**. En «Correo de tu cuenta de Mercado Pago» escribe el correo de ese comprador.

Tarjeta de prueba: Mastercard 5474 9254 3267 0366, CVV 123, vencimiento 11/30. El **nombre del titular** decide el resultado: `APRO` aprueba, `FUND` rechaza por fondos y `CONT` deja el pago pendiente. [Otras tarjetas](https://www.mercadopago.com.mx/developers/es/docs/subscriptions/additional-content/your-integrations/test/cards).

Un local con plan pagado no puede contratar otro hasta que termine el periodo, así que sigue este orden y usa la cuenta indicada. Crea antes dos locales con cuenta desde la superadministración, para los casos 11 a 13 («local A» y «local B»).

| # | Cuenta | Qué hacer | Qué debe pasar | Resultado |
|---|---|---|---|---|
| 1 | `retailer@demo.com` | Plan Básico mensual, titular `FUND` | El plan no se activa | |
| 2 | La misma | Titular `CONT` | «Pago sin confirmar»; el plan no se activa | |
| 3 | La misma | Escribir un correo distinto al del comprador | Mercado Pago rechaza el pago; el plan no se activa | |
| 4 | La misma | Plan Básico mensual, titular `APRO` | «Activa», total $336.40, y un cobro en «Tus pagos» con «Factura pendiente» | |
| 5 | La misma y `superadmin@demo.com` | Capturar datos fiscales y, en `/superadmin/facturacion`, registrar un folio | El locatario ve «Facturado» y el folio | |
| 6 | Las mismas | Devolver ese cobro desde el panel del vendedor y pulsar «Comprobar cobros en Mercado Pago» | Pasa a «Devueltos y contracargos» y pide corregir la factura | |
| 7 | `retailer@demo.com` | Cancelar el plan | «Cancelada», con la fecha hasta la que se conserva; en Mercado Pago aparece cancelada | |
| 8 | `comercio.mirador@demo.com` | Pagar con saldo de la cuenta de prueba | Igual que el caso 4 | |
| 9 | La misma y `superadmin@demo.com` | Devolver ese cobro (si el 8 falló, contrata antes con tarjeta `APRO`) e intentar registrar su factura, sin comprobar antes | El sistema lo impide y explica dónde registrarla si ya se emitió | |
| 10 | `admin@demo.com` | Plan Plaza **anual**, `APRO` | Mercado Pago acepta 12 meses y cobra $22,132.80; se renueva en un año | |
| 11 | Local A, con túnel | Abrir un pago en una pestaña y dejarlo ahí; contratar otro plan desde Loyvanta; intentar pagar el primero | Mercado Pago rechaza el primer enlace o, si lo cobra, el sistema lo devuelve solo | |
| 12 | Local B, con túnel | Pagar un plan y **cerrar la pestaña antes de volver a Loyvanta** | El cobro aparece en `/superadmin/facturacion` sin haber abierto el portal del local | |
| 13 | `superadmin@demo.com` | Desactivar el local B | Su suscripción aparece cancelada en Mercado Pago | |

En los casos 6 y 9 anota también si llegó el aviso `payment` y qué estado informó Mercado Pago. Si puedes, repite el 9 con una devolución parcial: el sistema solo contempla devoluciones totales.

**Aviso de renovación.** No uses un proveedor de correo real. Levanta un buzón local con `docker run --rm -p 1025:1025 -p 8025:8025 axllent/mailpit` y agrega a `server/.env` `SMTP_URL="smtp://localhost:1025"` y `MAIL_FROM="avisos@example.com"`. Contrata un plan mensual y, cuando falten siete días o menos para su renovación, pulsa «Enviar avisos pendientes» en `/superadmin/facturacion`. El correo se lee en `http://localhost:8025`. No sirve cambiar la fecha en la base: el sistema la vuelve a leer de Mercado Pago antes de avisar.

**Renovación.** El producto solo cobra por mes o por año, así que no puede verse una renovación el mismo día. Deja activa la suscripción del caso 10 o contrata otra mensual y revísala un mes después, o prueba aparte en Mercado Pago una suscripción con frecuencia de un día para observar sus avisos.

## 4. Al terminar

1. Cancela todas las suscripciones de prueba y borra esas variables de `server/.env`.
2. Guarda la tabla con los resultados.
3. Para activar los cobros deben pasar todos, salvo el 8. No hay un interruptor para el plan anual: si falla el caso 10, no actives nada hasta corregirlo.
4. La renovación rechazada y el contracargo quedan sin probar: revísalos con los primeros clientes.
