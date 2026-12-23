# Plazas: alta, cuentas y suspensión

Cómo da de alta y administra plazas la superadministración de la plataforma. El diseño está en
[docs/adr-multitenant.md](../adr-multitenant.md). Aplica solo a Loyvanta: no se mezcla con los
datos de Zeqhora ni de SchoolCoins.

## Qué es una plaza

- Cada plaza es un inquilino aislado: sus socios, saldos, locatarios, cupones, campañas,
  alertas y métricas no se comparten con otras plazas.
- Un socio tiene una cuenta por plaza. El mismo correo puede registrarse en dos plazas y
  tendrá dos cuentas con saldos distintos.
- Estados:
  - **En preparación (`DRAFT`)**: solo entra su administración. No aparece en la lista de
    plazas de la app ni del inicio de sesión de socios, y sus locatarios no pueden entrar.
  - **Activa (`ACTIVE`)**: abierta a socios y locatarios.
  - **Suspendida (`SUSPENDED`)**: nadie de la plaza puede entrar; las sesiones abiertas se
    cierran en la siguiente petición. Los socios ven el aviso de plaza suspendida; la
    administración y los locatarios ven «Tu plaza está suspendida. Comunícate con el equipo de
    Loyvanta.». No se borra ningún dato.

## Desde el portal `/superadmin` (forma habitual)

1. Inicia sesión con tu correo, contraseña y el código de tu app de autenticación.
2. **Nueva plaza**: nombre, identificador (minúsculas, números y guiones; aparece en el inicio
   de sesión y en los enlaces `?plaza=`) y ciudad. Créala en preparación mientras la
   administración carga el perfil y los locatarios; actívala cuando esté lista.
3. En el detalle de la plaza:
   - **Crear cuenta de administración**: nombre y correo. La contraseña temporal se muestra
     **una sola vez**: cópiala y entrégala por un medio seguro (no por chat grupal ni correo
     sin cifrar). Al entrar por primera vez, la persona debe cambiarla.
   - **Crear locatario**: datos del local y de su responsable. Igual que arriba, la contraseña
     temporal se muestra una sola vez y se cambia en el primer acceso.
   - **Generar nueva contraseña temporal** para una cuenta de administración o de locatario
     (contraseña olvidada o cuenta que nunca entró). La anterior deja de servir, se cierran
     todas sus sesiones abiertas y la persona debe cambiarla al entrar. Se muestra una sola
     vez y queda en la bitácora. Hazlo solo a petición de la propia persona o de la
     administración de su plaza, confirmada por un canal conocido.
   - Si creas o restableces varias cuentas seguidas, cada contraseña temporal queda en una
     lista hasta que la descartes: entrégala antes de pulsar «Ya la entregué».
   - **Activar o desactivar** un locatario. Mientras está desactivado, su cuenta no puede
     entrar ni registrar compras.
   - **Suspender** o **activar** la plaza, y corregir su nombre o ciudad.
4. El perfil completo de la plaza (razón social, RFC, contacto, logotipo) lo mantiene su propia
   administración en `/admin/plaza`. El identificador y el estado solo los cambia la
   superadministración.

La superadministración no ve datos personales de socios (solo conteos), no lee las solicitudes
de demo y no puede mover puntos ni canjear.

## Respaldo por línea de comandos (operador)

Desde `server/`, con la cadena de conexión de operador en `DATABASE_URL` (la del runtime,
`loyvanta_api`, no puede crear superadministradores). Sin `--production` los scripts se niegan a
usar una base que no sea local.

```bash
# Primer superadministrador (no hay alta por HTTP)
npm run superadmin:create -- --email <correo> --name "<nombre>" --production

# Recuperación de una cuenta de superadministración (ver «Si se pierde el segundo factor»)
npm run superadmin:reset -- --email <correo> --production

# Plaza con su primera cuenta de administración (activa; --draft para dejarla en preparación)
npm run plaza:create -- --slug plaza-centro --name "Plaza Centro" --city Puebla \
  --admin-email <correo> --admin-name "<nombre>" --production

# Suspender y reactivar
npm run plaza:suspend -- --slug plaza-centro --production
npm run plaza:suspend -- --slug plaza-centro --reactivate --production
```

Las contraseñas temporales se imprimen una sola vez y no quedan guardadas en claro. Las acciones
por línea de comandos no pasan por la bitácora del portal: anota quién y cuándo en el registro
de operación del equipo.

## Bitácora

Cada acción del portal (`LOGIN`, `SETUP_COMPLETE`, `PLAZA_CREATE`, `PLAZA_UPDATE`,
`PLAZA_SUSPEND`, `PLAZA_ACTIVATE`, `ADMIN_CREATE`, `STORE_CREATE`, `STORE_ACTIVATE`,
`STORE_DEACTIVATE`, `ADMIN_PASSWORD_RESET`, `RETAILER_PASSWORD_RESET`) queda en `SuperAdminAuditLog` en la misma transacción. La API solo puede
insertar en esa tabla. Para revisarla, usa la conexión de operador en una transacción de solo
lectura:

```sql
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '15s';
SELECT l."createdAt", s.email AS superadmin, l.action, p.slug AS plaza, l."targetType", l."targetId"
FROM loyvanta."SuperAdminAuditLog" l
JOIN loyvanta."SuperAdmin" s ON s.id = l."superAdminId"
LEFT JOIN loyvanta."Plaza" p ON p.id = l."plazaId"
ORDER BY l."createdAt" DESC
LIMIT 100;
ROLLBACK;
```

## Si se pierde el segundo factor de una cuenta de superadministración

No hay recuperación por el portal. Antes de nada, confirma la identidad de quien lo pide por un
canal conocido (no por el mismo correo o chat desde donde llegó la petición). Luego hay dos
opciones; en ambas, registra quién, cuándo y por qué en el registro de operación del equipo.

**A. Restablecer la cuenta existente (recomendado).** Desde `server/`, con la conexión de
operador de producción en `DATABASE_URL` (rol `postgres`, nunca la del runtime: la guarda de
`SuperAdmin` se lo impide):

```bash
npm run superadmin:reset -- --email <correo> --production
```

El script borra el secreto TOTP, exige cambiar la contraseña, cierra todas las sesiones abiertas
de la cuenta e imprime una contraseña temporal **una sola vez**; entrégala por un medio seguro.
Al entrar en `/superadmin`, la persona configura de nuevo su app de autenticación y elige una
contraseña nueva.

Si no puedes correr el script, el mismo bloqueo se hace en SQL con la conexión de operador (SQL
Editor de Supabase o `psql`), sin pegar ninguna contraseña ni secreto en la consulta. Deja la
cuenta sin acceso hasta generarle una contraseña temporal con el script:

```sql
BEGIN;
UPDATE loyvanta."SuperAdmin"
SET "totpSecret" = NULL, "totpEnabledAt" = NULL, "totpLastStep" = NULL,
    "mustChangePassword" = true, "passwordChangedAt" = now()
WHERE "email" = '<correo de la cuenta>';
-- Debe decir UPDATE 1; si no, ROLLBACK.
COMMIT;
```

**B. Crear otra cuenta y retirar la anterior.** Un operador crea una cuenta nueva con
`npm run superadmin:create -- --email <correo nuevo> --name "<nombre>" --production` y bloquea la
anterior con el `UPDATE` de la opción A (sin contraseña temporal, nadie puede volver a entrar con
ella hasta que se le genere una).

## Locatarios creados por la administración de una plaza

Cuando la administración de una plaza crea un locatario desde `/admin/locatarios/nuevo`, el
servidor genera la contraseña temporal; se muestra una sola vez y el locatario debe cambiarla
al entrar (8 caracteres o más).
