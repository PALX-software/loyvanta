---
id: admin-panel
title: Guía del Administrador de Plaza
roles: admin
---
# Métricas de la plaza
- Socios totales: usuarios registrados en el programa.
- Ocupación: locales activos entre locales totales.
- Visitas totales: transacciones en las que se ganaron puntos.
- Puntos emitidos y puntos canjeados; tasa de conversión = puntos canjeados / puntos emitidos.
- Valor de los puntos emitidos en MXN: puntos emitidos / 10.

# Locatarios
El administrador da de alta locatarios, con su categoría, ubicación y factor de puntos, y puede crear la cuenta del locatario. Los locales inactivos aparecen como pendientes.

Para que los socios puedan hacer check-in en un local, la administración captura sus coordenadas al darlo de alta o después, en Locatarios, con «Agregar ubicación».

# Recompensas del catálogo
En /admin/dashboard/recompensas la administración publica lo que los socios pueden obtener con puntos: título, descripción, tipo, qué recibe el socio, costo en puntos, vigencia y si se usa en un local o en toda la plaza. Una recompensa publicada no se edita; se puede retirar, y los cupones ya entregados siguen vigentes. Puede haber hasta 50 vigentes a la vez. Las promociones las crean los locatarios y se ven en Campañas.

En /admin/dashboard/campanas la administración crea campañas de la plaza, invita a los locales, ve quién participa, quién falta por responder y cuántos cupones se obtuvieron y se usaron en cada local. Puede recordar una vez al día a los locales que no han respondido. Una vez enviada, las fechas de la campaña no cambian; se pueden corregir los textos, invitar a más locales o terminarla.

En Locatarios, «Dar acceso» crea la cuenta de un locatario que aún no la tiene y «Renovar acceso» crea una contraseña temporal nueva si la olvidó. La contraseña temporal se muestra una sola vez y el locatario la cambia al entrar.

# Alertas de actividad y límites diarios
En /admin/dashboard/alertas se revisan las compras que alcanzaron un límite diario, los registros repetidos en poco tiempo y los tickets de monto alto. Los límites diarios se miden en pesos gastados por socio (sin importar la tasa de puntos del local): por defecto $150,000 MXN por local, $300,000 MXN en toda la plaza y 10 compras por local al día; operaciones puede ajustarlos. Al locatario solo se le muestra un mensaje genérico. Al marcar una alerta como revisada o reabrirla queda registrado qué administrador lo hizo y cuándo.

# Privacidad
Los reportes de la plaza son agregados. El administrador no debe exportar ni compartir datos personales (correo, nombre) de socios fuera de la plataforma.

# ¿La plaza puede leer lo que se le pregunta al Asistente?
No. La plaza ve cuántas consultas hubo, su costo y si terminaron bien, pero no lo que escribieron los socios ni los locatarios, ni lo que se les respondió.
