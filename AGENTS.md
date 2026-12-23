# Desarrollo de Loyvanta

- En cada entrega, asigna a agentes independientes la revisión defensiva de los cambios de API y datos, y de los clientes web o móvil afectados. Evita que un agente sea el único revisor de sus propios cambios.
- Revisa los permisos de cada rol y la propiedad de los datos, el manejo de sesiones y secretos, la validación de entradas y la integridad de saldos ante reintentos y concurrencia. Incluye las dependencias y la configuración que cambien.
- Corrige los problemas confirmados dentro del alcance, agrega pruebas de regresión y pide una segunda revisión de las correcciones. Usa datos de prueba en ambientes aislados. Mantén separados los datos de Loyvanta, Zeqhora y SchoolCoins.
- Sube los cambios verificados al repositorio en una rama de trabajo, abre o actualiza el PR y revisa los resultados de CI. No publiques credenciales ni datos de clientes en código, registros o informes.
- Informa en español qué revisó cada agente, qué se corrigió, qué pruebas pasaron y qué falta. Distingue entre cambios en el PR, integración en master y despliegue.
- No incluyas referencias a Claude, a IA ni a herramientas de generación en commits, PR, comentarios de GitHub, código o documentación: sin líneas `Co-Authored-By`, `Claude-Session` ni «Generated with». Los mensajes de commit van en español, sin firmas de herramientas.
- Todo cambio de diseño, textos o material de marketing (landing, páginas públicas, precios, mensajes de la app) lo revisa un agente distinto de quien lo hizo: coherencia con el diseño oficial de Stitch, claridad y tono en español de México, accesibilidad y contraste, y que no prometa funciones, precios o resultados que el producto no tenga.
