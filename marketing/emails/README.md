# Secuencia de bienvenida — plantillas de correo

4 correos HTML listos para pegar en cualquier ESP (Mailchimp, Klaviyo, Customer.io, etc.). Diseño con tablas y estilos inline para máxima compatibilidad (incluye Outlook).

| Archivo | Asunto | Envío |
|---|---|---|
| `01-bienvenida.html` | Te damos la bienvenida a Loyvanta — tu membresía ya está lista | Día 0, inmediato al registro |
| `02-activacion.html` | Tu primer check-in te está esperando | Día 2, solo si no ha hecho check-in |
| `03-niveles.html` | Así subes de Silver a Gold | Día 6, o 1 día después del primer check-in |
| `04-upsell-elite.html` | ¿Quieres que tus compras sumen el doble? | Día 12, solo si ≥1 check-in y ≥100 pts |

Lógica de condiciones y envíos en el plan de campaña.

Los textos solo describen funciones reales: los niveles Silver, Gold y Platinum dependen del saldo de puntos (0, 5,000 y 15,000), bajan si un canje deja el saldo por debajo del mínimo y no traen beneficios propios; el único beneficio de Elite es el doble de puntos en compras registradas ($230.84 MXN al mes, IVA incluido —$199 + IVA—, y se conserva hasta el fin del periodo pagado si se cancela). `web/scripts/marketing-copy.test.mjs` falla si reaparecen promesas de beneficios que el producto no tiene, y `web/scripts/email-contrast.test.mjs` si un texto queda con contraste menor a 4.5:1 sobre su fondo.

## Merge tags a reemplazar en tu ESP

- `{{first_name}}` — nombre del usuario
- `{{points_balance}}` — saldo de puntos actual (solo en el correo 4)
- `{{app_link}}` — dominio de producción de Loyvanta cuando esté configurado, o el deep link de la app
- `{{unsubscribe_link}}` — lo genera automáticamente tu plataforma de email

## Cómo previsualizar

Abre cualquier `.html` directamente en el navegador, o súbelo a tu ESP y usa su previsualizador — el diseño no depende de ningún servidor.
