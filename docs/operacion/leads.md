# Solicitudes de demo (tabla `Lead`)

Operación del formulario «Solicita una demo» de la landing pública (`POST /public/leads`).
Aplica solo a los datos de Loyvanta: no se mezclan con los de Zeqhora ni SchoolCoins.

## Quién las revisa

- Responsable: la persona de ventas de Loyvanta designada por Loyvanta by Zeqhora. Revisa
  las solicitudes nuevas al menos una vez por día hábil y contesta por correo.
- Solo lo hace con la conexión de operador en una transacción de **solo lectura**, nunca con
  la cuenta del runtime (`loyvanta_api`), que solo puede insertar en `Lead` y no puede leerla.
- No se copian solicitudes a hojas compartidas, chats ni tickets. Si hay que pasar un
  contacto a otra persona, se envía solo lo necesario (nombre, empresa, correo).

## Conexión de solo lectura

La verificación de `infra/supabase/dedicated-setup.py --verify` exige que en el esquema
`loyvanta` solo tengan permisos el dueño y `loyvanta_runtime`, así que hoy no hay un rol de
consulta aparte. Se usa la URL de operador (rol `postgres`) guardada fuera del repositorio,
siempre dentro de una transacción de solo lectura que termina en `ROLLBACK`:

```sql
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '15s';
-- consultas de la sección siguiente
ROLLBACK;
```

Un rol de consulta propio (`SELECT` sobre `Lead` y su política RLS) requiere cambiar antes
la verificación del generador; queda como mejora pendiente.

## Consultar

```sql
-- Últimos 30 días, más recientes primero
SELECT "createdAt", name, company, city, "storeCount", email, phone, role, plan, message
FROM loyvanta."Lead"
WHERE "createdAt" >= now() - interval '30 days'
ORDER BY "createdAt" DESC;

-- Envíos repetidos desde la misma red (misma huella de IP)
SELECT "ipHash", count(*), min("createdAt"), max("createdAt")
FROM loyvanta."Lead" GROUP BY "ipHash" HAVING count(*) > 3 ORDER BY 2 DESC;
```

`ipHash` es una huella seudonimizada e irreversible (HMAC-SHA256) de la IP. La clave es
`LEAD_IP_HASH_KEY` si está definida (secreto propio, opcional) o, si no, una derivada de
`JWT_SECRET`. Cambiar cualquiera de las dos hace que las huellas nuevas ya no coincidan con
las anteriores; no se puede recuperar la IP.

## Exportar a CSV

Solo cuando haga falta y con el mínimo de columnas. Para que una hoja de cálculo no
interprete un campo como fórmula, cualquier valor que empiece con `=`, `+`, `-` o `@` se
antepone con un apóstrofo (`'`):

```sql
\copy (
  SELECT to_char("createdAt", 'YYYY-MM-DD HH24:MI') AS fecha,
         CASE WHEN name    ~ '^[=+@-]' THEN '''' || name    ELSE name    END AS nombre,
         CASE WHEN company ~ '^[=+@-]' THEN '''' || company ELSE company END AS empresa,
         CASE WHEN city    ~ '^[=+@-]' THEN '''' || city    ELSE city    END AS ciudad,
         CASE WHEN email   ~ '^[=+@-]' THEN '''' || email   ELSE email   END AS correo,
         CASE WHEN phone   ~ '^[=+@-]' THEN '''' || phone   ELSE phone   END AS telefono,
         role AS perfil, plan,
         CASE WHEN message ~ '^[=+@-]' THEN '''' || message ELSE message END AS mensaje
  FROM loyvanta."Lead" ORDER BY "createdAt" DESC
) TO 'leads.csv' WITH (FORMAT csv, HEADER true)
```

El archivo se guarda cifrado o en una carpeta de acceso restringido y se borra al terminar.

## Conservación y purga mensual

Las solicitudes se conservan como máximo **12 meses**. El primer día hábil de cada mes un
operador (rol `postgres`, nunca el runtime) ejecuta:

```sql
BEGIN;
DELETE FROM loyvanta."Lead" WHERE "createdAt" < now() - interval '12 months';
COMMIT;
```

y anota la fecha y el número de filas borradas (no su contenido) en la bitácora de operación.

## Derechos ARCO

Las solicitudes de acceso, rectificación, cancelación u oposición llegan al correo de
privacidad indicado en el Aviso de privacidad (`/aviso-de-privacidad`).

1. Registrar la fecha de recepción. Plazo: responder en un máximo de **20 días hábiles** y, si
   procede, hacerlo efectivo dentro de los **15 días hábiles** siguientes.
2. Pedir que acredite su identidad (por ejemplo, responder desde el mismo correo registrado o
   identificación oficial) antes de entregar o cambiar datos.
3. Buscar sus registros por correo: `SELECT * FROM loyvanta."Lead" WHERE email = lower('<correo>');`
4. Acceso: enviar sus datos por el mismo canal. Rectificación: `UPDATE` con un operador.
   Cancelación u oposición: `DELETE ... WHERE email = lower('<correo>')` con un operador.
5. Responder por escrito y guardar solo la constancia (fecha, tipo de solicitud y resultado).

## Límites del formulario

Se aplican en memoria en cada instancia de la API (hay 2): por IP (`LEADS_MAX_PER_IP`, 5 por
hora; IPv6 agrupado por /64), por correo (`LEADS_MAX_PER_EMAIL_PER_DAY`, 3 al día) y global
(`LEADS_MAX_GLOBAL_PER_HOUR`, 200 por hora y por instancia, es decir, hasta 400 en total).
Al superarlos la API responde 429 con un mensaje genérico. Un reinicio del contenedor
reinicia los contadores.

## Pendiente

- Rol de consulta de solo lectura propio (ver arriba).
- Guardar la versión del aviso aceptada (`privacyVersion`) requiere una migración nueva; se
  hará junto con la próxima migración del esquema.
