# Reglamento de cada programa de lealtad

**Borrador 0.1. Completar por programa antes de admitir participantes.**

## Identificación y reglas económicas

| Elemento | Condición que se publicará |
|---|---|
| Programa, vigencia y territorio | [PENDIENTE] |
| Organizador y contacto de aclaración | [PENDIENTE: persona legal, no solo nombre de plaza] |
| Comercios participantes y su adhesión | [PENDIENTE] |
| Elegibilidad y costo de participación | [PENDIENTE] |
| Acumulación | [PENDIENTE: compra elegible, fórmula, redondeo, límites y plazo de acreditación] |
| Exclusiones y comprobantes | [PENDIENTE] |
| Naturaleza y uso de los puntos | [PENDIENTE: confirmar si son únicamente beneficios promocionales] |
| Caducidad | [PENDIENTE: regla, inicio del cómputo y avisos] |
| Canje | [PENDIENTE: costo, stock, confirmación, entrega y restricciones] |
| Puntos ante devoluciones | [PENDIENTE: reversos y tratamiento de puntos ya canjeados] |
| Salida de comercio o cierre de programa | [PENDIENTE: aviso, plazo de canje y responsable del remedio] |

No deducir una equivalencia monetaria de la fórmula de acumulación. Este borrador no autoriza a comercializar puntos como dinero, depósitos o instrumentos de inversión. Si se pretende vender saldos, permitir retiros, transferencias o uso fuera del programa, definir primero el modelo y revisar su tratamiento jurídico específico.

## Ficha obligatoria de recompensa

Cada oferta identificará beneficio exacto, proveedor legal y contacto, establecimientos, puntos necesarios, stock, vigencia, exclusiones, requisitos de entrega y solución si no puede cumplirse. No anunciar «ilimitado» si existen límites no visibles. Conservar la oferta aceptada y la referencia de canje.

## Aclaraciones y cambios

El participante podrá reclamar movimientos no reconocidos por [PENDIENTE: canal]. El operador y el oferente revisarán la evidencia y comunicarán resultado en [PENDIENTE: plazo]. Los ajustes identificarán su motivo. No se crearán deudas monetarias por un saldo negativo sin fundamento contractual y legal revisado.

Los cambios se comunicarán con [PENDIENTE: anticipación], indicando su efecto. No reducir retroactivamente un beneficio ya confirmado por una modificación ordinaria del programa. Ante fraude documentado se permitirá revisión y aclaración del movimiento afectado.

Si un comercio deja de participar, su convenio y los avisos al usuario establecerán quién atiende canjes confirmados y puntos pendientes. El cierre no autoriza una pérdida automática sin evaluar los compromisos asumidos.

## Adhesión del comercio

El comercio [PENDIENTE: nombre legal, RFC y representante] acepta financiar y entregar los beneficios identificados en [PENDIENTE: fichas], designa el contacto [PENDIENTE] y se obliga al procedimiento de salida acordado. Alcance de acceso a datos: el del anexo de tratamiento. Firma, fecha y versión: [PENDIENTE].

## Reglas observadas, sujetas a cierre contractual

En `server/src/routes/retailer.ts` la compra acredita `Math.round(monto MXN × pointsPerUnit)`; `server/src/lib/points.ts` conserva un multiplicador para cuentas con la suscripción de socio retirada, que ya no se puede contratar. El check-in acredita `Math.round(10 × pointsPerUnit)`, una vez por tienda y socio cada 30 minutos y hasta 6 veces al día por socio (`CHECKIN_DAILY_LIMIT`), sujeto al radio configurado (60 metros por defecto), sin multiplicador Elite. Los niveles por saldo son Silver desde 0, Gold desde 5,000 y Platinum desde 15,000; pueden bajar al canjear.

No se observó caducidad de puntos en su modelo de saldo; los cupones y promociones sí tienen vencimiento propio. Un cupón se usa una sola vez: el locatario lee un código de 10 minutos que muestra el socio y lo confirma (`server/src/lib/couponCodes.ts`). La documentación de conocimiento menciona un valor aproximado de puntos, pero no se lo convierte aquí en una promesa de retiro en dinero. Confirmar reglas contractuales y consistencia con toda la publicidad antes de adoptar el reglamento. Evidencia ampliada en el [inventario](14_INVENTARIO_Y_BRECHAS.md).
