# Elevva

App de fidelidad para centro comercial, con tres perfiles: Usuario de Recompensas, Administrador de Plaza y Locatario (Panel de Comercio).

## Estructura

- `server/` — API (Express + Prisma + PostgreSQL)
- `mobile/` — App móvil (Expo / React Native)
- `web/` — Landing page + portales web (`/miembro`, `/admin`, `/comercio`)

## Desarrollo

Requisitos: Node 22 y Docker (para PostgreSQL).

```bash
# 0. Base de datos (PostgreSQL en Docker)
docker compose up -d db

# 1. Backend
cd server
cp .env.example .env        # ajusta JWT_SECRET
npm install
npx prisma migrate dev      # crea las tablas
npm run prisma:seed         # datos demo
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

## Tests

Los tests de la API corren contra una base de datos aparte (`elevva_test`) para no tocar tus datos:

```bash
docker compose exec db createdb -U elevva elevva_test   # solo la primera vez
cd server
npm test
```

GitHub Actions (`.github/workflows/ci.yml`) corre en cada push y PR: tests de la API con PostgreSQL real, revisión de que las migraciones coinciden con el esquema, lint + build de la web y chequeo de tipos de la app móvil.

## Cambios en la base de datos

1. Edita `server/prisma/schema.prisma`
2. `npx prisma migrate dev --name describe-el-cambio` (genera la migración en `prisma/migrations/`)
3. Sube la migración junto con el cambio. En producción se aplica con `npm run prisma:deploy`.

## Cuentas demo

| Rol | Ruta | Correo | Contraseña |
|---|---|---|---|
| Usuario (móvil o `/miembro`) | — | `javier@demo.com` | `demo1234` |
| Administrador de Plaza | `/admin` | `admin@demo.com` | `demo1234` |
| Locatario | `/comercio` | `retailer@demo.com` | `demo1234` |

## Elevva Elite (suscripción, Stripe test mode)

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
