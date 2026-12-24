# Inventario de datos y brechas documentales

Revisión estática sobre `c63e1e9`. No acredita despliegue, contratación con proveedores ni ejecución de procesos. Rutas relativas a la raíz del repositorio.

## Datos y flujos observados

| Tratamiento | Evidencia | Información y situación |
|---|---|---|
| Alta de miembro | `server/src/routes/auth.ts`; `server/prisma/schema.prisma`, User | Plaza, nombre, correo, credencial, código, nivel, puntos y fechas; correo único por plaza. No recoge versión legal o edad en el registro revisado |
| Administración y comercio | `server/prisma/schema.prisma`, Admin, Plaza, Retailer, Store | Contactos, nombres comerciales y legales, datos fiscales y dirección; no asumir que todos son datos exclusivamente corporativos |
| Compras y canjes | PointsTransaction, UserCoupon, PromotionRedemption | Cuenta, tienda, monto, puntos, descripción y fechas. La referencia de ticket interviene en el registro de compra; no se identificó carga de imagen del ticket en ese flujo |
| Ubicación | `mobile/src/lib/checkin.ts`; `server/src/routes/points.ts` | Permiso puntual, coordenadas para cercanía, visita persistida como movimiento; revisar logs externos antes de afirmar que no se conserva ubicación |
| Elite | Subscription, User; `server/src/lib/mercadopago.ts`; `server/src/lib/stripeCheckout.ts` | Referencias, estado, importe configurado, fechas y URL de checkout. Mercado Pago recibe correo y referencia; Stripe nombre, correo e identificador |
| Solicitud de demo | Lead; `server/src/routes/publicLeads.ts` | Nombre, empresa, ciudad, número de locales, correo, teléfono opcional, rol, plan, mensaje, aceptación con fecha, huella de red y navegador. Falta versión del aviso |
| Consultas del servicio | AssistantRun; `server/src/assistant/runs.ts`; `server/src/assistant/agent.ts` | Pregunta, respuesta, actor, rol y ejecución. La plaza solo ve el uso, no la pregunta ni la respuesta. Historial y resultados se envían a Anthropic; retención y condiciones por verificar |
| Revisión de movimientos | FraudAlert y FraudAlertEvent | Relación con cuenta y tienda, indicadores, administrador revisor y fechas; son datos vinculables, no anónimos |
| Sesión web | `web/app/lib/session.ts` | Token en localStorage para miembro, comercio y plaza; sessionStorage para superadministración; confirmar expiración y borrado por rol |
| Sesión móvil | `mobile/src/lib/tokenStorage.ts`; `mobile/src/context/AuthContext.tsx` | Token en almacenamiento seguro nativo; perfil y plaza recordada en AsyncStorage; alternativa web y migración de almacenamiento anterior |

## Proveedores y alcance contractual

- Mercado Pago y Stripe: flujos construidos para cobrar a socios, hoy cerrados en la API. No se acreditó cobro B2B por ese mismo flujo.
- Anthropic: procesamiento externo de consultas. Documentar destinatario, finalidad, condiciones, región, retención y acceso.
- Alojamiento y base: existe configuración para Cloudflare, Google Cloud y Supabase. No asumir que todos están activos ni una región por defecto; capturar evidencia del entorno real y contratos.
- Permisos y almacenamiento local: distinguir almacenamiento necesario de cookies y rastreo de terceros. La falta de una librería de analítica no prueba ausencia de tráfico adicional en producción.

## Brechas verificables

1. El aviso en `web/app/aviso-de-privacidad/page.tsx` es para el formulario de demo. No cubre integralmente cuentas, movimientos, ubicación, suscripciones ni consultas.
2. El registro revisado acepta plaza, nombre, correo y contraseña, y ahora guarda en User la versión del aviso para socios y su fecha, cuando está publicado; sigue sin evidencia de aceptación de términos. Lead registra fecha de aceptación, pero no versión.
3. Al construir el cobro a locatarios y plazas: el checkout existente, hoy cerrado, no guarda versión contractual ni autorización separada en el esquema local. No confundir autenticación con aceptación de condiciones.
4. También para ese cobro: no se identificó un mecanismo local de aviso previo a la renovación. Verificar los servicios de los proveedores antes de concluir que ningún aviso existe.
5. El socio puede eliminar su cuenta (`docs/perfiles.md`, "Baja de un socio"). La conservación de cuentas de socio y de sus preguntas al Asistente tiene una tarea, apagada (`server/src/lib/memberRetention.ts`); los demás modelos siguen sin política ejecutable. Cancelar Elite solo atiende la suscripción.
6. `docs/operacion/leads.md` establece purga mensual y 12 meses, pero requiere operador y bitácora; el código por sí solo no prueba que se ejecute. No generalizar 12 meses a todo el producto.
7. La asignación de responsabilidad plaza/comercio/operador, la entrega de recompensas y las reglas de salida requieren contrato; no se deducen de los nombres de roles técnicos.
8. El código confirma reglas de puntos. El titular decidió que los socios no pagan nada. El código no resuelve por sí mismo RFC, contratos de clientes, elegibilidad de menores o precio comercial B2B.

El [plan de cierre](15_PLAN_DE_CIERRE.md) convierte estas brechas en tareas comprobables. Ninguna se marca resuelta por añadir documentación.

## Actualización por aislamiento de plazas

Se incorporó el merge `c63e1e9` (PR 15) antes de cerrar este inventario. Los modelos operativos incorporan `plazaId` y la cuenta se identifica por plaza y correo. La documentación contractual debe mantener ese alcance, sin prometer saldos o Elite compartidos. SuperAdmin incorpora identidad y datos de autenticación; SuperAdminAuditLog relaciona acciones, actor, destino, plaza, huella de red y fecha. Sus identificadores pueden vincularse a personas y requieren inventario y retención, aunque no repitan nombre o correo. Se revisaron esquema, registro y almacenamiento; no se certifica aquí la efectividad de todo el aislamiento.
