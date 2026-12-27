# Publicar la app de socios en App Store y Google Play

La app nunca se ha publicado. El proyecto ya puede compilarse para las dos tiendas; faltan las cuentas y lo marcado `[PENDIENTE]`.

## Antes de empezar

| Qué | Detalle |
|---|---|
| Identificador | Propuesta: `mx.com.loyvanta.app`, en `mobile/app.json` (`ios.bundleIdentifier` y `android.package`). **[PENDIENTE: confirmarlo]**. Después de publicar no se puede cambiar. |
| Apple Developer | 99 USD al año. A nombre de una persona física, su nombre legal aparece como vendedor. |
| Google Play Console | Una cuenta personal nueva debe tener una prueba cerrada con al menos 12 personas durante 14 días seguidos antes de publicar. |
| Expo | Compila en la nube. El plan gratis incluye 15 compilaciones al mes por sistema. |
| Aviso de privacidad para socios | Las tiendas piden su dirección. Se publica con los pasos de [DEPLOYMENT.md](../../DEPLOYMENT.md). **[PENDIENTE: revisión legal y autorización]** |
| Cuenta para los revisores | Un socio de una plaza activa, con puntos y un cupón. Su contraseña va solo en el formulario de cada tienda, nunca en este repositorio. **[PENDIENTE]** |
| Teléfonos reales | La app no se ha probado en teléfonos. Revisar teclado, permiso de ubicación, letra grande y lectura del QR en caja. **[PENDIENTE]** |

La app es solo para iPhone (`supportsTablet: false`): se puede agregar iPad después, pero no quitarlo.

## Compilar

Desde `mobile/`, en una computadora con Node 22 y la sesión de Expo iniciada:

```bash
npm ci
npx eas-cli@latest login
npx eas-cli@latest init    # agrega el proyecto de Expo a app.json: guardar ese cambio
# La misma dirección de la API que usa la web, con https y sin barra final. No es un secreto.
npx eas-cli@latest env:set --environment preview --environment production \
  --name EXPO_PUBLIC_API_URL --value "https://…" --visibility plaintext

npx eas-cli@latest build --profile preview --platform android   # instalable para probar
npx eas-cli@latest build --profile production --platform all    # para las tiendas
npx eas-cli@latest submit --profile production --platform ios   # y después android
```

Sin `EXPO_PUBLIC_API_URL` la compilación se detiene (`scripts/check-build-env.cjs`). El número de compilación aumenta solo; la versión visible se cambia en `app.json`. La primera subida a Google Play se hace a mano, desde Play Console.

Los íconos y la pantalla de inicio salen de la marca de `web/app/icon.svg` con `node scripts/render-icons.cjs`. La pantalla de inicio solo se ve completa en una compilación `preview` o `production`.

## Ficha (borrador)

| Campo | Texto |
|---|---|
| Nombre (máx. 30) | Loyvanta |
| Subtítulo, App Store (máx. 30) | Puntos y premios en tu plaza |
| Descripción corta, Google Play (máx. 80) | Suma puntos en los locales de tu plaza y cámbialos por recompensas y cupones. |
| Palabras clave, App Store (máx. 100) | puntos,plaza,recompensas,cupones,lealtad,compras,locales,socio,promociones,centro comercial |
| Categoría | Compras |
| Sitio de ayuda | Dirección pública de la web |
| Eliminación de cuenta | `/eliminar-cuenta` de la web |
| Correo | hola@loyvanta.com.mx |

Descripción:

> Loyvanta es el programa de recompensas de tu plaza.
>
> Muestra tu código en caja al pagar en los locales participantes y suma puntos con tus compras. Después, cámbialos por recompensas y cupones.
>
> Con la app puedes:
> • Ver tus puntos y cuánto te falta para el siguiente nivel.
> • Encontrar los locales participantes de tu plaza.
> • Canjear recompensas y usar tus cupones en caja.
> • Registrar tu visita cuando estás cerca de un local participante.
> • Consultar tu historial y resolver dudas con el Asistente.
>
> Ser socio no tiene costo. Para usar la app necesitas que tu plaza participe en Loyvanta.
>
> La ubicación es opcional: solo se usa mientras tienes la app abierta, para registrar visitas y mostrar distancias.

## Formularios de privacidad (borrador)

Respuestas según lo que hace el código hoy. Deben coincidir con el aviso publicado y revisarse junto con él.

| Dato | ¿Se guarda? | Para qué |
|---|---|---|
| Nombre, correo e identificador de cuenta | Sí, ligado a la cuenta | Funcionamiento de la app |
| Compras registradas por los locales, puntos, visitas y cupones | Sí, ligado a la cuenta | Funcionamiento de la app; revisión de compras atípicas |
| Preguntas al Asistente y sus respuestas | Sí, ligado a la cuenta | Funcionamiento de la app. Las procesa un proveedor externo |
| Ubicación precisa | No. Solo se envía al registrar una visita y no se guarda; se guardan el local y la fecha. Las distancias del directorio se calculan en el teléfono | Funcionamiento de la app |

Sin publicidad, sin rastreo entre apps y sin pagos dentro de la app. Los datos viajan cifrados y el socio puede eliminar su cuenta desde su Perfil.

## Puntos que pueden detener la revisión

- **Asistente en App Store.** Apple pide decir qué datos se comparten con terceros y obtener permiso antes (norma 5.1.2(i)). La app lo pide la primera vez que se abre el Asistente. El texto dice «un proveedor externo en Estados Unidos», sin su nombre: hay rechazos en los que Apple pidió identificarlo. Si ocurre, hay que nombrarlo en ese texto y en el aviso.
- **Asistente en Google Play.** Las apps cuya función central es generar respuestas deben permitir reportarlas desde la app. Aquí es una función secundaria y no se incluyó. Si Google lo pide, hay que agregarlo.
- **Edad.** El aviso fija 18 años. La clasificación de cada tienda se responde en su cuestionario y es independiente.
- **Capturas.** Las de borrador usan una plaza y locales ficticios. Conviene repetirlas con la plaza real.
