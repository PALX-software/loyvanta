# Loyvanta by Zeqhora — preparación para producción

## Arquitectura

- Web Next.js y portales de miembro, comercio y administración.
- API Node.js 22 / Express con Prisma y PostgreSQL.
- App Expo para iOS y Android.
- Supabase de Zeqhora (proyecto compartido): esquema PostgreSQL privado `loyvanta` y buckets privados de destino `loyvanta-stores`, `loyvanta-promotions` (validar su creación antes de integrar Storage). No exponer el esquema a PostgREST ni usar la cuenta `postgres` en el API.
- Cloudflare: DNS y alojamiento web según la compatibilidad del build. El dominio de producción queda pendiente de registro y verificación.

## Base de datos

El esquema privado ya fue creado con 11 tablas y RLS. El rol `loyvanta_runtime` es un rol de grupo NOLOGIN, sin privilegios sobre tablas de Zeqhora. Antes de publicar, crear una cuenta de conexión restringida que herede únicamente este rol y guardar su contraseña en el almacén de secretos del entorno del API. No subir credenciales al repositorio ni compartirlas en archivos o mensajes.

El entorno de producción requiere `DATABASE_URL` con el pooler de sesión de Supabase (5432), esquema `loyvanta` y SSL obligatorio. Formato ilustrativo (no contiene credenciales):

```
postgresql://<login>.<project-ref>:<password>@<session-pooler>:5432/postgres?schema=loyvanta&sslmode=require&connection_limit=3
```

**No ejecutar** `prisma migrate dev`, `prisma db push`, `prisma migrate deploy`, el seed, tests o evaluaciones contra el proyecto compartido sin un plan de migración revisado. Las tablas existentes se crearon previamente. Auditoría de solo lectura (21 de diciembre de 2026): las dos migraciones del repositorio coinciden con las 11 tablas, 121 columnas, 22 restricciones y 30 índices del esquema privado. No existe historial `_prisma_migrations`. Falta establecer la línea base de Prisma sin recrear tablas o tocar `public`. Seed, pruebas y evaluaciones están restringidos a las bases locales `loyvanta`, `loyvanta_test` y `loyvanta_eval`.

### Cambio de identidad técnica

El cambio de nombre del esquema, rol y políticas se realiza con el archivo operativo [infra/supabase/rename-loyvanta.sql](infra/supabase/rename-loyvanta.sql), solo en el proyecto compartido de Zeqhora, después de validar dependencias y antes de desplegar la nueva API. El archivo no es una migración Prisma para la base local. Conserva los identificadores de objetos de PostgreSQL, los registros y los privilegios existentes; aborta si detecta un estado inesperado. Verificar el aislamiento de `loyvanta`, los permisos efectivos y las 11 tablas tras su ejecución.

Los buckets originales están vacíos según auditoría; crear los nuevos buckets privados por Dashboard o API de Storage con límite de 5 MiB y tipos JPEG, PNG y WebP. No editar directamente los registros de `storage.buckets` para renombrar buckets. Verificar los objetos y permisos antes de cualquier retiro de los buckets anteriores.

### Línea base pendiente

Solo desde un entorno de migraciones autorizado, con una credencial de administración del esquema privado (no la credencial del runtime), confirmar la URL de conexión y volver a comparar el esquema antes de marcar las migraciones como aplicadas:

```sh
npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code
npx prisma migrate resolve --applied 20261110024725_init
npx prisma migrate resolve --applied 20261110025254_assistant_runs
npx prisma migrate status
```

Detenerse si hay diferencias o si se detectan cambios concurrentes. No usar `migrate deploy` hasta completar y verificar la línea base. Guardar la URL de migraciones por separado de `DATABASE_URL` del runtime.

## Cloudflare Pages y API

Configurar el proyecto Pages conectado al repositorio **PALX-software/loyvanta**, cuando se autorice la publicación:

| Ajuste | Valor |
|---|---|
| Rama de producción | `master` |
| Directorio raíz | `web` |
| Comando de compilación | `npm run build && node scripts/verify-static-export.mjs` |
| Directorio de salida | `out` |
| Node | 22 (`NODE_VERSION=22`) |
| `LOYVANTA_STATIC_EXPORT` | `1` |
| `NEXT_PUBLIC_API_URL` | Origen HTTPS del API real, sin barra final |

La compilación falla si el origen HTTPS no está configurado. El build convencional de Next.js sigue disponible sin `LOYVANTA_STATIC_EXPORT`. No añadir secretos al entorno público del frontend. Los portales estáticos no contienen información privada de los usuarios; los datos se solicitan al API, que debe seguir verificando autorización por rol y plaza. Restringir el acceso al ambiente de prueba antes de usar usuarios reales.

La API dispone de un contenedor Node.js 22 / Prisma que se puede construir desde `server` con `docker build -t loyvanta-api .`. La imagen no incluye credenciales y ejecuta un usuario no privilegiado. Necesita variables de producción y configurar `IMAGE_STORAGE=supabase` para alojamiento con disco efímero. Solo se admite `IMAGE_STORAGE=local` en producción si se declara `LOCAL_UPLOADS_PERSISTENT=true` y se monta realmente el volumen en `/app/uploads`. El endpoint `/health` comprueba el proceso y `/ready` la conexión a PostgreSQL. CI comprueba únicamente el arranque de la imagen, sin conectarse a Supabase. No se ha contratado Cloudflare Containers (requiere Workers Paid), ni desplegado todavía la API.

## Variables de producción

| Aplicación | Variable | Uso |
|---|---|---|
| API | `NODE_ENV=production` | Activa protecciones de producción. |
| API | `DATABASE_URL` | Login dedicado, SSL y esquema privado. |
| API | `JWT_SECRET` | Secreto aleatorio de al menos 32 caracteres. |
| API | `CLIENT_URL` | Origen HTTPS confirmado del portal web. |
| API | `CORS_ALLOWED_ORIGINS` | Orígenes adicionales HTTPS, separados por comas (opcional). |
| API | `PORT` | Puerto del servicio. |
| Web | `NEXT_PUBLIC_API_URL` | Origen HTTPS público del API, sin barra final para Pages. |
| Web | `LOYVANTA_STATIC_EXPORT=1` | Activa la exportación estática para Cloudflare Pages. |
| Móvil | `EXPO_PUBLIC_API_URL` | URL HTTPS pública del API. |

`ALLOW_SELF_SCAN` nunca debe habilitarse en producción. Stripe y el asistente permanecen deshabilitados mientras no existan claves configuradas de forma segura. Los proveedores de imágenes local y Supabase están implementados. Antes de usar el proveedor Supabase, completa la configuración y las pruebas reales de [Storage privado](infra/supabase/storage-setup.md). El frontend mantiene las URLs `/uploads/<nombre>` y nunca recibe credenciales de Storage.

## Lista de verificación

- Storage: creación de buckets privados, identidad dedicada, políticas RLS y una carga/descarga real en ambiente de prueba. El bucket de promociones queda reservado para una futura carga específica; las rutas actuales de logo y portada utilizan el bucket de tiendas. La creación y la concesión de acceso no se automatizan con credenciales globales.

1. Confirmar dominio y titularidad de la marca; configurar DNS solo después del registro.
2. Elegir el hosting compatible con Express, Prisma y almacenamiento persistente; el runtime de Supabase Edge Functions no equivale a un servidor Node permanente.
3. Verificar la línea base de migraciones y habilitar la cuenta de conexión aislada en el almacén de secretos.
4. Compilar y desplegar el API en un ambiente privado de prueba; comprobar `/health` y `/ready`.
5. Configurar y compilar el portal y app móvil apuntando a la URL HTTPS del API.
6. Crear las cuentas iniciales de administración con credenciales únicas (no ejecutar el seed demo en la nube).
7. Probar sesiones, segregación de roles, registro de compras, puntos, cupones, carga de imágenes y checkout de prueba antes de abrir al público.
