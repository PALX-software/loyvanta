# Storage privado de Loyvanta

El proyecto Supabase original se comparte con Zeqhora. **Bloqueo vigente:** no crear ni activar la identidad de Storage en el proyecto compartido; usar un proyecto Loyvanta dedicado y auditado. Las instrucciones del Dashboard compartido que siguen son un inventario histórico y los pasos de políticas se pueden reutilizar solo en el proyecto dedicado. Los buckets compartidos ya existen, pero no tienen una identidad de aplicación habilitada. **No utilizar `service_role`, `sb_secret_*`, claves S3 globales, ni iniciar sesión con la cuenta administradora de Zeqhora** desde el proceso del API. Esas credenciales abarcan recursos ajenos. Las credenciales de esta integración jamás deben ir al frontend, GitHub o mensajes.

1. En [Storage del proyecto Zeqhora](https://supabase.com/dashboard/project/xbdowxyqbukfeewmimgo/storage/files), crear mediante Dashboard/API los buckets privados `loyvanta-stores` y `loyvanta-promotions`, límite 5 MiB y tipos `image/jpeg`, `image/png`, `image/webp`. Los buckets antiguos fueron auditados como vacíos; no eliminarlos sin volver a verificar su contenido y dependencias. No cambiar directamente las filas en `storage.buckets`.
2. Crear mediante Auth una identidad dedicada exclusiva para las imágenes, con contraseña fuerte y correo controlado, sin asociarla a una organización, perfil, rol o usuario comercial de Zeqhora. Confirmar que no hereda acceso a información privada de Zeqhora a través de sus políticas de Auth, Data API o Storage. Si no puede garantizarse el aislamiento, **no activar esta integración en el proyecto compartido**. Elegir un proyecto independiente o una credencial de almacenamiento con alcance a un solo bucket.
3. Con el UUID exacto verificado de esa identidad, preparar y revisar estas políticas de inserción y lectura (el marcador es deliberado y debe reemplazarse; no ejecutar tal como está). No conceder `UPDATE` o `DELETE`, ni usar una condición genérica para todos los usuarios autenticados.

```sql
CREATE POLICY loyvanta_image_upload ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'loyvanta-stores'
    AND (SELECT auth.uid()) = '<UUID IDENTIDAD DEDICADA>'::uuid
    AND name ~ '^[0-9a-f-]{36}\.(jpg|png|webp)$'
  );
CREATE POLICY loyvanta_image_read ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'loyvanta-stores'
    AND (SELECT auth.uid()) = '<UUID IDENTIDAD DEDICADA>'::uuid
    AND name ~ '^[0-9a-f-]{36}\.(jpg|png|webp)$'
  );
```

El bucket de promociones queda privado sin políticas nuevas hasta implementar su flujo. Revisar el asesor de Supabase tras aplicar las políticas, y probar también acceso denegado de identidades diferentes.

4. Guardar en el almacén de secretos del hosting de la API:
   - `IMAGE_STORAGE=supabase`
   - `LOYVANTA_STORAGE_URL`: origen HTTPS del proyecto (sin barra final).
   - `LOYVANTA_STORAGE_PUBLISHABLE_KEY`: clave `sb_publishable_...` (no clave global privilegiada).
   - `LOYVANTA_STORAGE_EMAIL`, `LOYVANTA_STORAGE_PASSWORD`: credenciales de la identidad dedicada.
   - `LOYVANTA_STORAGE_USER_ID`: UUID de esa identidad para verificar la sesión.
5. Probar con un logo raster sin datos sensibles. La API valida tamaño, firma del formato y MIME, carga el archivo con UUID aleatorio sin sobreescritura y sirve únicamente imágenes mediante `GET /uploads/:filename`. Estos logos y portadas son material de marketing público, aunque el bucket es privado; no cargar contratos, documentos personales u otros datos sensibles en este flujo. Verificar que SVG, HTML, nombres arbitrarios, acceso a otros buckets y credenciales incorrectas no funcionen. No se almacenan URLs firmadas efímeras en PostgreSQL.

Para desarrollo local, configurar `IMAGE_STORAGE=local`. En producción solo usar local si el volumen persistente se monta y se declara `LOCAL_UPLOADS_PERSISTENT=true`. URLs locales anteriores requieren migración de objetos antes de cambiar de proveedor. La auditoría de solo lectura del esquema compartido `loyvanta` (21/12/2026) encontró cero referencias locales y cero referencias no vacías en campos de logo, portada, fachada e imagen de cupones; hay que volver a verificar antes del cambio. No existe fallback silencioso a disco cuando falla Supabase. CI usa respuestas simuladas y un volumen temporal; aún hace falta una prueba real después de configurar Auth y buckets.

Referencias oficiales: [Storage privado](https://supabase.com/docs/guides/storage/buckets/fundamentals), [servir archivos](https://supabase.com/docs/guides/storage/serving/downloads), [diseño de esquema Storage](https://supabase.com/docs/guides/storage/schema/design).
