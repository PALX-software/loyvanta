# Secuencia de Bienvenida — Templates de Correo

4 correos HTML listos para pegar en cualquier ESP (Mailchimp, Klaviyo, Customer.io, etc.). Diseño con tablas y estilos inline para máxima compatibilidad (incluye Outlook).

| Archivo | Asunto | Envío |
|---|---|---|
| `01-bienvenida.html` | Bienvenido a Loyvanta — tu membresía ya está lista | Día 0, inmediato al registro |
| `02-activacion.html` | Tu primer check-in te está esperando | Día 2, solo si no ha hecho check-in |
| `03-niveles.html` | Así subes de Silver a Gold (y qué ganas) | Día 6, o 1 día después del primer check-in |
| `04-upsell-elite.html` | ¿Y si no esperaras a subir de nivel? | Día 12, solo si ≥1 check-in y ≥100 pts |

Lógica completa de branching y condiciones en el plan de campaña (ver conversación).

## Merge tags a reemplazar en tu ESP

- `{{first_name}}` — nombre del usuario
- `{{points_balance}}` — saldo de puntos actual (solo en el correo 4)
- `{{app_link}}` — dominio de producción de Loyvanta cuando esté configurado, o el deep link de la app
- `{{unsubscribe_link}}` — lo genera automáticamente tu plataforma de email

## Cómo previsualizar

Abre cualquier `.html` directamente en el navegador, o súbelo a tu ESP y usa su previsualizador — el diseño no depende de ningún servidor.
