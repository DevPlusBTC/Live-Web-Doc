# Preguntas frecuentes

## ¿Necesita servidor?

No. Un `.lwd` es HTML autocontenido: ábrelo con doble clic. Para servirlo, usa
cualquier carpeta estática con el MIME `text/html` (véase la
[guía de despliegue](guia-despliegue.md)).

## ¿Necesita JavaScript para las vistas?

No. Las vistas se declaran en el documento y el runtime las renderiza. El JS es
opcional para quien quiera ir más allá.

## ¿Es un framework?

No. Es un **formato de documento** con un runtime de referencia. No hay
`npm install` para usarlo, ni *build* obligatorio; el build sólo empaqueta.

## ¿Por qué no `.json` + JS?

Porque los datos quedarían separados de las vistas, la procedencia y las
políticas. En un `.lwd` todo viaja junto, en binario columnar, y el documento
es autocontenido.

## ¿Puedo editar un `.lwd`?

Sí, pero ten en cuenta que es HTML+binario. Lo práctico es editar el JSON de
origen y reempaquetar (`tools/build-lwd.js`). No es un formato de edición
directa.

## ¿Cómo se versiona?

- El **documento** lleva `meta.version` (`0.2`); el runtime rechaza versiones
  mayores.
- El **códec** tiene su propio byte de versión (`LWD2C`), independiente.
- Publica un `.lwd` nuevo para cada revisión; el archivo es inmutable por
  convención.

## ¿Cómo se comparte?

Como cualquier archivo: correo, chat, enlace de descarga, repositorio. No hace
falta alojarlo en ninguna plataforma concreta.

## ¿Qué pasa con la privacidad?

Los datos viven en el archivo y en la memoria del navegador; **no se envían a
ningún servidor** por el mero hecho de abrirlo. Si el documento usa una colección
viva (`stream`), esa conexión la declares tú y puedes desactivarla.

## ¿Es rápido?

El runtime decodifica 118.004 filas en ~0,1 s. Lo que tarda es la descarga: el
caso real pesa 3,36 MB (2,46 MB en brotli). Detalle y mediciones en
[`caso-sismos.md`](caso-sismos.md#6-coste-de-apertura-medido-con-matiz-de-entorno).

## ¿Puedo usarlo en un `iframe`?

Sí. Respeta la CSP del anfitrión: el runtime es inline, así que necesita
`script-src 'unsafe-inline'` y `style-src 'unsafe-inline'`.

## ¿Sobre qué licencias está?

Código: MIT. Documentación: CC-BY. Spec: licencias W3C de software y
documentación. Los datos llevan la licencia de su fuente (p. ej. CC-BY-4.0 en el
caso real). Detalle en [`licencias.md`](licencias.md).

## ¿Está aprobado como estándar?

No todavía: es una **propuesta** (WICG → W3C Working Group). Documentado en
[`proposal.md`](proposal.md), [`wicg-charter.md`](wicg-charter.md) y
[`wg-charter.md`](wg-charter.md). El estado actual está en
[`estado-y-hoja-de-ruta.md`](estado-y-hoja-de-ruta.md).

## ¿Cómo colaboro?

Revisa [`../README.md`](../README.md#contribuir) y la spec
([`../spec-v0.md`](../spec-v0.md)). Las dos implementaciones (JS y Python) y la
suite de conformidad tipo `web-platform-tests` están abiertas.

## ¿La CSP se aplica también en `file://`?

Sí. El documento lleva la CSP en un `<meta http-equiv>`, de modo que se aplica
también con doble clic, sin servidor. Lo que un `<meta>` no puede expresar es
`frame-ancestors`; esa directiva la añade el servidor (`tools/serve.js`).

## ¿Hay que descargar el documento entero?

No necesariamente. El generador incrusta un mapa de rangos con los límites de
cada bloque, y `tools/rangos.js` lo usa para pedir piezas sueltas o rehidratar un
esqueleto:

```bash
node tools/rangos.js --mapa doc.lwd
node tools/rangos.js --solo doc.lwd --pieza data
```

Y la **carga diferida** hace lo mismo con los datos: el documento abre con las
vistas vacías y las filas entran después, por el adaptador de red o desde un CSV,
pasando por la gobernanza y el CRDT (`tools/diferido.js`, demo `diferido.html`).

## ¿Los datos viajan cifrados entre nodos?

Sí. `src/transport.js` cifra el estado antes de salir y lo descifra al llegar
(AES-GCM-256 sobre PBKDF2-SHA256), de modo que el transporte da igual. El sobre es
autenticado: si se altera en tránsito, el descifrado rechaza.
