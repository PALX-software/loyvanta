# ADR: Loyvanta multitenant (una plaza comercial = un inquilino)

- Estado: aceptada
- Fecha: 2026-12-24
- Alcance: API (server), base de datos (Prisma y Supabase dedicado), portales web y app móvil

## Contexto

Hasta ahora cada despliegue de Loyvanta atendía a una sola plaza. `Store`, `User`, `Coupon`,
`Promotion`, `FraudAlert` y `AssistantRun` no tenían plaza; `Plaza` era solo el perfil del
administrador (`Plaza.adminId @unique`) y cualquier administrador veía todos los datos del
despliegue. El titular decidió operar varias plazas en una sola instalación, con aislamiento
completo entre ellas, y ser el **superadministrador** de la plataforma: quien da de alta
plazas, administradores de plaza y locatarios.

## Decisión

1. **La plaza es el inquilino.** Cada socio, comercio, cupón, promoción, movimiento de puntos,
   canje, alerta antifraude y ejecución del asistente pertenece a exactamente una plaza.
2. **Una cuenta de socio y unos puntos por plaza.** Un socio de la plaza A no existe en la B.
   El mismo correo puede registrarse en dos plazas: son dos cuentas distintas, con contraseña,
   saldo, nivel, cupones y Elite propios.
3. **La plaza nunca se toma de un valor que mande el cliente para leer datos.** Sale del token
   firmado y se vuelve a comprobar contra la base en cada petición. El único valor de plaza que
   acepta la API desde el cliente es `plazaSlug` en el registro y el inicio de sesión de socio
   (y `?plaza=` en el directorio público), y solo para elegir a qué plaza entrar.
4. **Superadministrador de plataforma separado.** Tabla `SuperAdmin` sin plaza, rol
   `superadmin` con audiencia JWT propia, alta solo por línea de comandos y segundo factor
   TOTP obligatorio. Cada acción queda en `SuperAdminAuditLog`.

## Modelo de datos

| Tabla | Plaza | Cómo |
|---|---|---|
| `Plaza` | es el inquilino | `slug` único (`[a-z0-9-]`, 3–48, CHECK en SQL), `status` `DRAFT` \| `ACTIVE` \| `SUSPENDED` (CHECK), `profileStatus` (`DRAFT` \| `COMPLETE`, el antiguo `status` del formulario de perfil). Sin `adminId`. |
| `Admin` | `plazaId` requerido | Varios administradores por plaza. El correo sigue siendo único global porque el administrador entra sin elegir plaza. `mustChangePassword` para contraseñas temporales. |
| `Store` | `plazaId` requerido | |
| `Retailer` | hereda de su `Store` (1:1) | El correo sigue siendo único global (entra sin elegir plaza). `mustChangePassword`. |
| `User` (socio) | `plazaId` requerido | `@@unique([plazaId, email])`. `memberCode` **sigue siendo único global**: el código identifica una sola cuenta en registros, alertas y soporte, no hay ambigüedad posible y el espacio de códigos sobra; aun así, el comercio solo encuentra socios de su plaza porque la búsqueda lleva `plazaId`. |
| `Coupon` | `plazaId` requerido | Un cupón sin tienda es de toda la plaza, por eso la plaza va en el cupón. |
| `UserCoupon`, `PointsTransaction`, `Promotion`, `PromotionRedemption`, `PlazaCampaign`, `CampaignInvitation`, `FraudAlert`, `FraudAlertEvent`, `AssistantRun` | `plazaId` redundante requerido | Permite filtrar e indexar por plaza sin uniones (agregados del tablero) y, sobre todo, permite las llaves foráneas compuestas de abajo. |
| `Subscription` | hereda del socio | Toda lectura parte del socio autenticado o de un id del proveedor guardado en la fila; no hay relación con otra entidad de plaza que se pueda cruzar. |
| `Lead` | global | Formulario de la plataforma, no de una plaza. |
| `SuperAdmin`, `SuperAdminAuditLog` | globales | La bitácora guarda `plazaId` (opcional) de la plaza afectada. |

**Imposible mezclar en la base.** Las tablas con plaza tienen `@@unique([id, plazaId])` y las
filas hijas apuntan con llaves foráneas **compuestas** `(xId, plazaId) → (id, plazaId)`:
un movimiento de un socio de A no puede apuntar a una tienda de B, un cupón de A no puede
asignarse a un socio de B, una alerta de A no puede revisarla un administrador de B, etc. Son
llaves foráneas normales que Prisma modela (no hay triggers ni funciones, que la verificación
del Supabase dedicado prohíbe). Con `storeId` nulo (cupón de plaza, canje sin tienda) la llave
compuesta no aplica y basta la de `plazaId`.

Unicidades revisadas:

- Correo de socio: por plaza.
- `ticketReference` de compras: ya era por tienda (el id del movimiento es
  `sha256(storeId, ticket)`), y la tienda es de una sola plaza: queda por plaza sin cambios.
- Clave de idempotencia de compras: igual, por tienda.
- `Coupon.code`: no tiene restricción de unicidad; no cambia.
- `stripeCustomerId`/`stripeSubscriptionId`: por cuenta de socio (cobro retirado: los socios ya no pagan; ver `adr-suscripciones-elite.md`).

Índices nuevos por `plazaId` en todas las tablas con plaza, más
`PointsTransaction(plazaId, type, createdAt)` y `FraudAlert(plazaId, reviewedAt, createdAt)`
para el tablero y la lista de alertas.

## Cómo se resuelve la plaza en cada portal

Los tokens de administrador, comercio y socio llevan `sub`, `role` y `plazaId`, con audiencia
`loyvanta-plaza`. En **cada** petición el middleware (`requireRole`/`requireAuth` en
`server/src/middleware/auth.ts`):

1. verifica la firma, la audiencia y que el rol sea el de la ruta;
2. busca la fila del actor **con ese `plazaId`** (`User.plazaId`, `Admin.plazaId`,
   `Retailer.store.plazaId`); si no existe, 401 (sesión no válida). Un token con un `plazaId`
   alterado no pasa la firma, y uno firmado para otra cuenta no coincide con la fila;
3. comprueba el estado de la plaza: `SUSPENDED` responde 403 `PLAZA_SUSPENDED` a todos;
   `DRAFT` responde 403 `PLAZA_INACTIVE` a socios y comercios (el administrador sí entra para
   preparar su plaza antes de activarla);
4. deja `req.plazaId` y, para el administrador o comercio con contraseña temporal, solo permite
   el cambio de contraseña (403 `PASSWORD_CHANGE_REQUIRED`).

- **Socio:** `POST /auth/register` y `POST /auth/login` piden `plazaSlug`. La lista para elegir
  sale de `GET /public/plazas` (solo plazas `ACTIVE`: id, slug, nombre, ciudad y logo; sin datos
  fiscales ni de contacto). Plaza inexistente, correo inexistente y contraseña incorrecta
  responden exactamente el mismo 401. Límites de intentos por IP y por (plaza, correo).
- **Comercio:** la plaza sale de su `Store`.
- **Administrador:** la plaza sale de `Admin.plazaId`.
- **Directorio (`GET /stores`):** con token de la plaza, la del token; sin token, `?plaza=slug`
  de una plaza `ACTIVE`; si no, 400.
- **Webhooks de pago:** resuelven la fila de `Subscription` o el socio por el id del proveedor
  guardado (únicos globales) y solo tocan esa cuenta; no aceptan plaza ni socio del cuerpo.

Los tokens emitidos antes de este cambio no tienen `plazaId` ni audiencia y dejan de servir:
todos vuelven a iniciar sesión una vez.

## Defensa en profundidad

1. **Aplicación, consulta por consulta.** `scoped(req)` (`server/src/lib/tenant.ts`) devuelve
   un cliente de Prisma extendido que agrega `plazaId` a todas las operaciones de los modelos
   con plaza (en `where` con `AND`, también en `findUnique`/`update`/`delete`; en `data` de
   `create`/`createMany`/`upsert`) y rechaza cambiar `plazaId` en un `update`. `Retailer` se
   filtra por `store.plazaId`, `Subscription` por `user.plazaId` y `Plaza` por su `id`. Las
   rutas usan ese cliente; el cliente global queda para las funciones de biblioteca que reciben
   `plazaId` explícito (abono de puntos, antifraude, Elite) y para SQL crudo, que lleva
   `"plazaId" = $1` escrito a mano.
2. **Base de datos.** Llaves foráneas compuestas (arriba): aunque una consulta olvidara el
   filtro, la base no acepta filas que mezclen plazas.
3. **Pruebas.** `server/test/tenantIsolation.test.ts` crea dos plazas completas y comprueba,
   endpoint por endpoint, que un actor de A no puede leer, listar, contar, modificar ni canjear
   nada de B, incluidos ids de B en parámetros y cuerpo.
4. **RLS por plaza (diseñada, no activada; ver abajo).**

### RLS por plaza

Diseño: cada tabla con plaza tendría una política para `loyvanta_runtime`
`USING ("plazaId" = current_setting('app.plaza_id', true)) WITH CHECK (mismo)`, y la API
abriría cada petición autenticada con una transacción que haga
`SELECT set_config('app.plaza_id', $1, true)` (equivalente a `SET LOCAL`). El inicio de sesión,
el directorio público, los webhooks y el superadministrador usarían un segundo rol con una
política distinta (`app.scope = 'platform'`).

Por qué no se activa ahora:

- Prisma 5.22 no permite fijar una variable de sesión por petición sin envolver **todas** las
  consultas en una transacción interactiva (`$transaction` + `set_config`). La API hace
  consultas fuera de transacción, en paralelo (`Promise.all`) y transacciones propias con
  bloqueos consultivos; convertir todo a una transacción por petición alarga la vida de las
  conexiones del *session pooler* (límite de 5 conexiones de `loyvanta_api`) y cambia la
  semántica de aislamiento de flujos que hoy están probados contra concurrencia (abonos,
  canjes, Elite).
- Con el *session pooler*, un `SET` (no `SET LOCAL`) quedaría pegado a la conexión y la
  siguiente petición podría heredar la plaza anterior: el error sería silencioso y grave.
- La verificación de `infra/supabase/dedicated-setup.py` exige hoy exactamente una política
  `USING (true)` por tabla; cambiarla requiere rehacer esa verificación y su prueba.

La prueba `tenantIsolation.test.ts` («RLS por plaza: pendiente documentado») deja constancia de
que las políticas siguen siendo `USING (true)` y de que el aislamiento depende de las capas 1–3.
**Pendiente:** evaluar RLS cuando la API pase a Prisma 6+ con extensiones de transacción por
petición, o a un pooler en modo transacción con `set_config(..., true)`, midiendo el efecto en
el límite de conexiones.

## Superadministrador

- **Alta solo por CLI:** `npm run superadmin:create -- --email … --name …` imprime una sola vez
  una contraseña temporal aleatoria. Se niega a correr contra una base que no sea local salvo
  con `--production` explícito. Nunca hay alta por HTTP.
- **Inicio de sesión:** `POST /superadmin/auth/login` con límite de intentos más estricto
  (cada 15 min: 5 fallos por correo desde una misma dirección, 25 por correo desde cualquiera, 20
  por IP y 5 códigos incorrectos con la contraseña correcta) y el mismo 401, con el mismo tiempo de
  respuesta, para correo inexistente y contraseña incorrecta.
- **Primer acceso:** con la contraseña temporal se recibe un token de configuración
  (audiencia `loyvanta-superadmin-setup`, 10 minutos) que solo sirve para generar el secreto
  TOTP (se muestra una vez como URI `otpauth://` y código QR) y confirmar con un código, a la
  vez que se elige una contraseña nueva de 12 caracteres o más.
- **TOTP (RFC 6238)** implementado con `node:crypto` (HMAC-SHA1, 6 dígitos, 30 s, ±1 paso de
  tolerancia), probado con los vectores del RFC. Un código no se puede reutilizar: se guarda el
  último paso aceptado (`totpLastStep`) con una actualización condicional. El secreto se guarda
  cifrado con AES-256-GCM y su propia llave (`TOTP_ENCRYPTION_KEY`, obligatoria en producción,
  secreto `loyvanta-totp-key` en Cloud Run): una copia de la base no basta para generar códigos.
- **Sesión:** token con audiencia `loyvanta-superadmin`, 8 horas, verificado contra la tabla
  `SuperAdmin` en cada petición (debe existir, con TOTP activo y su secreto, y sin cambio de
  contraseña pendiente). Los tokens de plaza no sirven en `/superadmin/*` y el de
  superadministrador no sirve en ninguna ruta de plaza (audiencias distintas). En la web, el
  token de la plataforma se guarda en `sessionStorage`: solo vale en la pestaña donde se inició
  sesión y se pierde al cerrarla (la pantalla de acceso lo avisa: «Por seguridad, tu sesión de
  plataforma solo vale en esta pestaña.»). Las sesiones de plaza siguen en `localStorage`.
- **Revocación al cambiar la contraseña (todas las cuentas):** socios, administración,
  locatarios y superadministración tienen `passwordChangedAt`. El token lleva esa marca en
  milisegundos (`pwd`) y la API lo rechaza si no coincide con la de la base, así que cambiar la
  contraseña o recibir una temporal nueva cierra todas las sesiones anteriores, incluso las
  emitidas en el mismo segundo (`iat` solo tiene segundos). El cambio de contraseña devuelve un
  token nuevo para la sesión que lo hizo. Los tokens sin `pwd` (anteriores a esta versión) se
  rechazan: tras el despliegue todos vuelven a iniciar sesión.
- **Peticiones en vuelo (aceptado):** la marca se comprueba al inicio de cada petición. Una
  petición que ya pasó la autenticación cuando se cambia la contraseña, se genera una temporal
  nueva, se suspende la plaza o se desactiva el comercio termina con la sesión anterior; la
  siguiente ya se rechaza. Se acepta porque la ventana dura lo que una petición (máximo 60 s en
  Cloud Run) y bloquear filas de cuenta en cada petición costaría conexiones del pooler.
- **Qué puede hacer** (`/superadmin/*`, siempre con `plazaId` explícito en la ruta y validado):
  listar plazas con conteos, crear, editar, suspender y reactivar plazas; crear administradores
  de plaza y locatarios (tienda + cuenta) con contraseña temporal que se muestra una vez y debe
  cambiarse en el primer acceso; generar una contraseña temporal nueva para una cuenta de
  administración o de locatario (obliga a cambiarla y cierra sus sesiones); activar y
  desactivar locatarios. Un locatario desactivado no tiene sesión (`STORE_INACTIVE`) hasta que
  se reactive.
- **Qué no puede hacer:** ver datos personales de socios (solo conteos), leer leads, mover
  puntos ni canjear.
- **Bitácora:** `SuperAdminAuditLog` (superadministrador, acción, plaza, objetivo, fecha, HMAC
  de la IP con la misma derivación de llave que `Lead.ipHash`) se escribe en la misma
  transacción que la acción. El rol de la API solo puede insertar (`GRANTS` en
  `dedicated-setup.py`); la bitácora se consulta directamente en la base.
- **Permisos del runtime sobre `SuperAdmin`:** solo `SELECT` y `UPDATE` (no `INSERT` ni
  `DELETE`). Las cuentas se crean únicamente por CLI con la conexión de operador. No se usan
  permisos por columna porque la verificación del Supabase dedicado no los admite; en su lugar,
  un disparador `BEFORE UPDATE` (`loyvanta_guard.superadmin_update_guard`, en un esquema sin
  permisos para el runtime y verificado por su código exacto en `dedicated-setup.py`) impide a
  cualquier rol que no sea el dueño de la tabla cambiar `id`, `email`, `name` o `createdAt`,
  quitar o cambiar un segundo factor activo (`totpEnabledAt`, `totpSecret`) y volver a exigir
  el cambio de contraseña. Los pasos de la API (configurar TOTP, confirmarlo, cambiar la
  contraseña temporal, avanzar `totpLastStep`) siguen permitidos, y el operador puede
  restablecer el segundo factor. El disparador solo existe en Supabase: la base local de
  desarrollo y pruebas no tiene esos roles.

### Riesgos aceptados

- **La superadministración puede llegar a ver datos de socios por un camino indirecto.** No
  tiene lectura de socios, pero puede crear una cuenta de administración en cualquier plaza (o
  generar una contraseña temporal nueva para una existente) y entrar con ella al panel de esa
  plaza, que sí muestra socios. Se acepta como control de procedimiento: solo se crean o
  restablecen cuentas de administración a petición escrita de la plaza, y ambas acciones quedan
  en la bitácora (`ADMIN_CREATE`, `ADMIN_PASSWORD_RESET`) con quién, cuándo y para qué cuenta.
  La revisión periódica de la bitácora debe cotejar cada una con su solicitud.
- **`TOTP_REQUIRED` confirma la contraseña.** Con correo y contraseña correctos y sin código, el
  inicio de sesión responde `TOTP_REQUIRED` (distinto del 401 genérico). Quien ya tiene la
  contraseña sabe así que es correcta, pero sigue necesitando el segundo factor; esa respuesta
  no cuenta como intento fallido y los códigos incorrectos sí, con el límite estricto (5 por
  correo y 20 por IP cada 15 minutos). Se acepta para poder pedir el código en un segundo paso.
- **Enumeración de correos globales.** Los correos de administración, locatarios y
  superadministración son únicos en toda la plataforma (no por plaza), así que al dar de alta
  una cuenta con un correo usado en otra plaza la respuesta es 409. Solo lo ven la
  superadministración y la administración de una plaza al crear cuentas; el inicio de sesión
  sigue respondiendo igual para correo inexistente y contraseña incorrecta. Se acepta porque
  esas personas ya son de confianza y el correo identifica a la cuenta en todas las plazas.

### Primer superadministrador en producción

1. Aplicar la migración manual en Supabase (ver `DEPLOYMENT.md`).
2. Desde una máquina de operador con la cadena de conexión de producción en `DATABASE_URL`:
   `npm run superadmin:create -- --email … --name … --production`.
3. Guardar la contraseña temporal impresa (no queda en ningún registro), entrar a
   `/superadmin`, configurar TOTP y elegir la contraseña definitiva.

## Migración

`server/prisma/migrations/20261224120000_multitenant` (y su versión para Supabase en
`infra/supabase/migrations-manual/`):

- Si la base tiene datos, la plaza más antigua (o una nueva si no había perfil) pasa a ser
  `plaza-principal`, `ACTIVE`, y **todo** (socios, tiendas, cupones, movimientos, alertas,
  ejecuciones del asistente y todos los administradores) se asigna a ella. Los demás perfiles de
  plaza, si los hubiera (antes había uno por administrador del mismo despliegue), quedan como
  plazas `DRAFT` vacías para que el operador decida.
- Sobre una base vacía no crea nada.
- Crea `SuperAdmin` y `SuperAdminAuditLog`.

Orden de despliegue: migración manual en Supabase → API → web (detalle en `DEPLOYMENT.md`).

## Alternativas descartadas

- **Una cuenta de socio global con saldos por plaza.** Más cómoda para quien visita varias
  plazas, pero obliga a separar saldo, nivel, cupones y Elite por plaza dentro de una misma
  cuenta y hace que cada plaza vea datos personales de socios de otras. El titular eligió
  cuentas separadas.
- **Una base o un esquema por plaza.** Aislamiento físico más fuerte, pero multiplica
  migraciones, conexiones (el pooler limita a 5) y despliegues manuales en Supabase.
- **Elegir la plaza con una cabecera o parámetro en cada petición.** Contradice la regla de no
  confiar en el cliente; la plaza ya va firmada en el token.
- **Triggers para comprobar la plaza de las filas hijas.** Funcionan, pero la verificación del
  Supabase dedicado prohíbe funciones en el esquema; las llaves foráneas compuestas logran lo
  mismo sin funciones.
- **Alta de plazas por HTTP sin segundo factor.** Superficie de ataque mayor; se exige TOTP y
  bitácora, y el alta de superadministradores sigue siendo solo por CLI.
