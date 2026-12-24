# Plan de cierre legal y operativo

Estado: borrador preparado; implementación y revisión independiente pendientes. No se han cambiado páginas públicas, cobros, datos ni despliegues.

| Prioridad | Trabajo | Criterio de cierre | Dependencia |
|---|---|---|---|
| Alta | Aviso integral de aplicación | Inventario validado, destinatarios y retención definidos, versión publicada y accesible en puntos de captura | Contratos, configuración y revisión jurídica |
| Alta | Evidencia de términos y privacidad | Versión, fecha, alcance y acción afirmativa vinculados a la cuenta; clientes web/móvil y API coherentes; pruebas de rechazo y compatibilidad | Texto final y migración |
| Alta (al cobrar a locatarios y plazas) | Autorización Elite | Precio total, periodicidad y cancelación visibles; constancia de autorización ligada a versión contractual antes de iniciar checkout | Texto final y revisión de clientes/API |
| Alta | Aviso previo de renovación | Entrega comprobable al menos cinco días naturales antes, sin duplicados ni avisos de suscripciones canceladas; pruebas de fechas y fallos | Proveedor de mensajería o capacidad verificada de pagos |
| Alta | Baja y derechos sobre datos | Canal probado, verificación proporcional, clasificación de solicitud, decisión, ejecución y evidencia; distinguir baja de suscripción y eliminación de cuenta | Política de retención y responsable operativo |
| Alta | Recompensas y salida de comercio | Oferente identificado, reglas aceptadas y procedimiento de beneficios pendientes | Acuerdo de plaza y comercios |
| Media | Conservación | Plazo y evento inicial por modelo; procedimiento de bloqueo, eliminación y respaldos; ejecución comprobada en entorno aislado | Criterios jurídicos y fiscales |
| Media | Relaciones con proveedores | Entidad, finalidad, países, datos, conservación, subcontratación y responsabilidades documentados | Acceso a contratos y configuración |
| Media | Contrato B2B | Cliente y facultades, precio total, alcance, soporte, renovación y anexo de datos completados | Condiciones comerciales y RFC |
| Media | Marca y entregables | Evidencia de titularidad y derechos, estrategia de registro y contratos de colaboradores | Historial de aportaciones y asesoría |

## Escenarios de aceptación para una entrega de implementación

1. Un alta nueva no se registra como aceptación de una versión inexistente; una cuenta anterior no recibe una aceptación ficticia retroactiva.
2. El cambio de términos conserva la versión anterior y su constancia; publicidad opcional nunca se acepta por defecto.
3. Checkout nuevo muestra total y recurrencia; volver del proveedor sin pago no habilita Elite. Una aceptación rechazada no genera suscripción.
4. Cancelación confirmada detiene renovaciones y conserva el periodo pagado; error del proveedor no se informa como éxito.
5. Avisos previos cubren cambio de fecha, fin de mes, fallos de envío, reintentos y cancelación; conservar evidencia de entrega sin copiar datos excesivos.
6. Una solicitud de eliminación resuelve suscripciones, movimientos que deban conservarse, datos de consultas, alertas, logs, exportaciones y respaldos; no basta borrar User.
7. Aceptaciones, solicitudes y membresías se asocian a cuenta y plaza correctas; dos cuentas con el mismo correo no intercambian expedientes ni consentimientos. Incluir superadministración y su bitácora en retención y derechos.
8. Los puntos de captura de ubicación y consultas explican el uso y los destinatarios pertinentes.

## Datos que no se pueden inventar

RFC/régimen fiscal; vigencia del domicilio y recepción del correo existente; precio y SLA para plazas/comercios; responsables y financiación de recompensas; audiencia/menores; contratos y regiones de proveedores; retención y conservación por obligaciones concretas.

## Revisión y entrega

Preparar rama y PR en borrador. Comprobar enlaces y consistencia documental. Mantener pendiente la revisión independiente exigida por `AGENTS.md`; su intento no equivale a aprobación. Antes de integrar una implementación, ejecutar pruebas de API, clientes y migraciones correspondientes en entorno aislado. Este PR documental no autoriza migraciones ni publicación de condiciones.
