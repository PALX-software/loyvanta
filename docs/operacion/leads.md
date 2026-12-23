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

`ipHash` es una huella cifrada (seudonimizada) de la IP: un HMAC-SHA256 con clave secreta.
Con ella no se puede ver la dirección. La clave es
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

Se aplican en memoria en cada instancia de la API (hay 2). Un reinicio del contenedor
reinicia los contadores.

| Límite | Variable | Valor | Al superarlo |
| --- | --- | --- | --- |
| Por IP (IPv4, o IPv6 por /64) | `LEADS_MAX_PER_IP` | 5 por hora | 429 genérico |
| Por bloque IPv6 /48 | `LEADS_MAX_PER_IPV6_48` | 20 por hora | 429 genérico |
| Por correo | `LEADS_MAX_PER_EMAIL_PER_DAY` | 3 al día | 201 `{ ok: true }` sin guardar |
| Global | `LEADS_MAX_GLOBAL_PER_HOUR` | 200 por hora y por instancia (hasta 400 en total) | 429 genérico |

- **Por correo:** la respuesta es la misma que la de un envío guardado, para no revelar qué
  correos ya enviaron solicitudes. El log solo registra el descarte, sin el correo.
- **Global:** el contador global vive aparte de los demás y no se puede desalojar. Si el
  `INSERT` falla, el envío devuelve su lugar en el contador global y en el del correo.
- Los contadores por correo (formulario e inicio de sesión) viven en un mapa propio al que
  solo llegan solicitudes válidas. Cuando un mapa se llena, se desalojan primero las
  entradas vencidas y después las que no han llegado a su límite. Las bloqueadas se quedan.

### Riesgo: el límite global puede usarse para negar el servicio

Quien envíe muchas solicitudes válidas desde muchas IP (por ejemplo, rotando bloques
IPv6) puede agotar el cupo global de una hora. Mientras dure, el formulario responde 429
también a los interesados reales. Los datos guardados no corren riesgo. El límite existe para
que un ataque no llene la tabla `Lead`.

Mitigación:

1. **Ahora:** si se detecta (muchos 429 en los logs del Worker o una ráfaga de filas con el
   mismo `ipHash` o con correos desechables), crear en Cloudflare una regla de *Rate
   limiting* para `POST /public/leads` (por ejemplo, 10 solicitudes por minuto por IP, con
   bloqueo de 1 hora) o una regla WAF temporal con *Managed Challenge* para esa ruta.
2. **Después:** agregar Cloudflare Turnstile al formulario y validar el token en la API
   antes de contar el envío en el cupo global.
3. Mientras tanto, el correo comercial publicado en el aviso de privacidad sigue disponible
   como canal alterno.

## Pendiente

- Rol de consulta de solo lectura propio (ver arriba).
- Guardar la versión del aviso aceptada (`privacyVersion`) requiere una migración nueva; se
  hará junto con la próxima migración del esquema.
