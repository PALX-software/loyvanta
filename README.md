# Loyvanta by Zeqhora

App de fidelidad para centro comercial, con tres perfiles: Usuario de Recompensas, Administrador de Plaza y Locatario (Panel de Comercio).

## Identidad y compatibilidad

Loyvanta es la plataforma de fidelización de Zeqhora. El nombre comercial reemplaza a Elevva; los identificadores internos existentes (`elevva`, claves de sesión y recursos de Supabase) se conservan para mantener la compatibilidad. El dominio y las direcciones de correo de producción están pendientes de validación y configuración.

## Estructura

- `server/` — API (Express + Prisma + SQLite)
- `mobile/` — App móvil (Expo / React Native)
- `web/` — Landing page + portales web (`/miembro`, `/admin`, `/comercio`)

## Desarrollo

```bash
# 1. Backend
cd server
npm install
npx prisma db push
npm run prisma:seed
npm run dev

# 2. App móvil
cd mobile
npm install
npm start
# Escanea el QR con Expo Go (mismo WiFi que tu compu)
# Ajusta EXPO_PUBLIC_API_URL en mobile/.env a la IP local de tu compu

# 3. Sitio web
cd web
npm install
npm run dev
```

## Cuentas demo

| Rol | Ruta | Correo | Contraseña |
|---|---|---|---|
| Usuario (móvil o `/miembro`) | — | `javier@demo.com` | `demo1234` |
| Administrador de Plaza | `/admin` | `admin@demo.com` | `demo1234` |
| Locatario | `/comercio` | `retailer@demo.com` | `demo1234` |

## Loyvanta Elite (suscripción, Stripe test mode)

Para activar los cobros de prueba:
1. Crea una cuenta gratis en [stripe.com](https://stripe.com) (no pide tarjeta en modo prueba)
2. Copia tu clave secreta de prueba desde el [dashboard](https://dashboard.stripe.com/test/apikeys) (`sk_test_...`)
3. Pégala en `server/.env` como `STRIPE_SECRET_KEY`
4. (Opcional, para webhooks locales) instala el [Stripe CLI](https://stripe.com/docs/stripe-cli) y corre:
   ```bash
   stripe listen --forward-to localhost:4000/subscription/webhook
   ```
   Copia el `whsec_...` que imprime a `STRIPE_WEBHOOK_SECRET` en `server/.env`

Sin estas claves, la app sigue funcionando normalmente — el botón de suscripción muestra "Próximamente" en vez de fallar.
