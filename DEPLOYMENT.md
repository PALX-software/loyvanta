# Loyvanta by Zeqhora — preparación para producción

## Arquitectura

- Web Next.js y portales de miembro, comercio y administración.
- API Node.js 22 / Express con Prisma y PostgreSQL.
- App Expo para iOS y Android.
- Supabase de Zeqhora (proyecto compartido): esquema PostgreSQL privado `elevva` y buckets privados `elevva-stores`, `elevva-promotions`. No exponer el esquema a PostgREST ni usar la cuenta `postgres` en el API.
- Cloudflare: DNS y alojamiento web según la compatibilidad del build. El dominio de producción queda pendiente de registro y verificación.

## Base de datos

El esquema privado ya fue creado con 11 tablas y RLS. El rol `elevva_runtime` es un rol de grupo NOLOGIN, sin privilegios sobre tablas de Zeqhora. Antes de publicar, crear una cuenta de conexión restringida que herede únicamente este rol y guardar su contraseña en el almacén de secretos del entorno del API. No subir credenciales al repositorio ni compartirlas en archivos o mensajes.

El entorno de producción requiere `DATABASE_URL` con el pooler de sesión de Supabase (5432), esquema `elevva` y SSL obligatorio. Formato ilustrativo (no contiene credenciales):

```
postgresql://<login>.<project-ref>:<password>@<session-pooler>:5432/postgres?schema=elevva&sslmode=require&connection_limit=3
```

**No ejecutar** `prisma migrate dev`, `prisma db push`, `prisma migrate deploy`, el seed, tests o evaluaciones contra el proyecto compartido sin un plan de migración revisado. Las tablas existentes se crearon previamente; es necesario comparar su DDL con las migraciones del repositorio y establecer la línea base de Prisma sin recrear tablas o tocar `public`. Seed, pruebas y evaluaciones están restringidos a las bases locales `elevva`, `elevva_test` y `elevva_eval`.

## Variables de producción

| Aplicación | Variable | Uso |
|---|---|---|
| API | `NODE_ENV=production` | Activa protecciones de producción. |
| API | `DATABASE_URL` | Login dedicado, SSL y esquema privado. |
| API | `JWT_SECRET` | Secreto aleatorio de al menos 32 caracteres. |
| API | `CLIENT_URL` | Origen HTTPS confirmado del portal web. |
| API | `CORS_ALLOWED_ORIGINS` | Orígenes adicionales HTTPS, separados por comas (opcional). |
| API | `PORT` | Puerto del servicio. |
| Web | `NEXT_PUBLIC_API_URL` | URL HTTPS pública del API. |
| Móvil | `EXPO_PUBLIC_API_URL` | URL HTTPS pública del API. |

`ALLOW_SELF_SCAN` nunca debe habilitarse en producción. Stripe y el asistente permanecen deshabilitados mientras no existan claves configuradas de forma segura. El almacenamiento actual de imágenes del API es local; antes de usar un hosting con disco efímero, integrar los buckets privados de Supabase con permisos limitados y revisar acceso a logotipos/promociones.

## Lista de verificación

1. Confirmar dominio y titularidad de la marca; configurar DNS solo después del registro.
2. Elegir el hosting compatible con Express, Prisma y almacenamiento persistente; el runtime de Supabase Edge Functions no equivale a un servidor Node permanente.
3. Verificar la línea base de migraciones y habilitar la cuenta de conexión aislada en el almacén de secretos.
4. Compilar y desplegar el API en un ambiente privado de prueba; comprobar `/health` y `/ready`.
5. Configurar y compilar el portal y app móvil apuntando a la URL HTTPS del API.
6. Crear las cuentas iniciales de administración con credenciales únicas (no ejecutar el seed demo en la nube).
7. Probar sesiones, segregación de roles, registro de compras, puntos, cupones, carga de imágenes y checkout de prueba antes de abrir al público.
