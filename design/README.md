# Tokens de diseño de Loyvanta

`design/tokens.json` es la **fuente única** de los valores visuales de la web y la app móvil: colores (semánticos y de niveles SILVER/GOLD/PLATINUM), espaciado, radios, escala tipográfica y familias de fuentes.

El diseño oficial de Google Stitch se importará aquí: sus colores, tipografía y medidas se copiarán a `tokens.json` y después se regenerarán los archivos de cada plataforma.

## Archivos generados (no editar a mano)

| Archivo | Uso |
| --- | --- |
| `web/app/tokens.css` | Variables CSS (`--background`, `--foreground`, `--mp-*`, `--lv-*`) y el bloque `@theme` de Tailwind. Se importa desde `web/app/globals.css`. |
| `web/app/lib/tokens.ts` | Objeto TypeScript que lee `web/app/lib/theme.ts`. |
| `mobile/src/tokens.ts` | Objeto TypeScript que lee `mobile/src/theme.ts`. |

El `theme.ts` de la web mantiene sus exportaciones de siempre (`colors`, `tierColors`, `tierLabels`, `spacing`, `radius`, `typography`). El de la app exporta `colors`, `tierLabels`, `spacing`, `radius` y `text`: cada estilo de `text` ya incluye la familia de su peso, porque en Android `fontWeight` no se aplica a las tipografías cargadas.

## Cambiar un token

1. Edita `design/tokens.json`.
   - `color`: paleta semántica (`primary`, `secondary`, `tertiary`, `background`, `surface`, `border`, `text*`, `success`, `danger`, …).
   - `tier`: color (nombre de un token de `color`) y etiqueta de cada nivel.
   - `web.aliases`: qué token de `color` usa cada variable CSS antigua (`--mp-navy`, `--background`, …) y su utilidad Tailwind (`bg-mp-navy`, …).
2. Regenera desde la raíz del repositorio:

   ```bash
   node design/build-tokens.mjs
   ```

3. Confirma en el mismo commit `tokens.json` y los archivos generados.

## Comprobación en CI

```bash
node design/build-tokens.mjs --check
```

Falla si algún archivo generado no coincide con `tokens.json`. Se ejecuta en el job `web` de `.github/workflows/ci.yml`. El script no tiene dependencias; solo requiere Node 18 o superior.
