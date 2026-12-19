# Registro del tipo de medio `.lwd` en IANA — borrador

**Estado:** borrador listo para enviar. **Responsable:** el mantenedor (requiere
el formulario web de IANA; no hay API ni forma de ejecutarlo desde el sandbox).
**Fecha del borrador:** 2026-12-18.

## 1. Decisión previa: qué nombre registrar

El proyecto usa hoy dos nombres y hay que **unificarlos antes de enviar**:

| Nombre | Dónde aparece |
|---|---|
| `application/vnd.livewebdoc` | `spec-v0.md` §9.1 (JSON-LD `encodingFormat`) |
| `application/lwd` | `docs/wg-charter.md` (D3) |

**Propuesta:** registrar **`application/lwd`** como tipo primario (es el nombre
que pide el charter y el más corto) y **`application/vnd.livewebdoc`** como
sinónimo opcional. Ambos deben quedar declarados en `spec-v0.md` y en
`docs/guia-despliegue.md`.

> Si se prefiere el árbol de vendedor, el formulario de IANA pide el nombre de la
> organización; en ese caso `application/vnd.livewebdoc` con organización
> «LiveWebDoc».

## 2. Formulario de IANA

<https://www.iana.org/form/media-types> — pestaña **Application**.

| Campo del formulario | Valor propuesto |
|---|---|
| Type name | `application` |
| Subtype name | `lwd` (o `vnd.livewebdoc`) |
| **Required parameters** | ninguno |
| **Optional parameters** | ninguno |
| **Encoding considerations** | `binary` (el documento puede llevar un blob columnar gzip en `<lwd-data>`) |
| **Security considerations** | ver §3 |
| **Interoperability considerations** | el documento es HTML autocontenido; el mismo tipo sirve para las variantes legible (JSON) y columnar (binario). |
| **Published specification** | `spec-v0.md` del repositorio (§1, §9.1) |
| **Applications that use this media type** | el visor aislado (`tools/visor.html`) y cualquier servidor estático que sirva `.lwd` |
| **Additional information** | alias: `application/vnd.livewebdoc` |
| **Intended usage** | `common` |
| **Restriction on usage** | ninguna |

## 3. Security considerations (texto propuesto, en inglés para el formulario)

> A `.lwd` document is self-contained, executable HTML: it may carry inline
> scripts and a columnar, optionally gzip-compressed data payload. Serving it
> as `application/lwd` must not change its execution semantics.
>
> Servers SHOULD serve `.lwd` with a restrictive `Content-Security-Policy`, with
> `X-Content-Type-Options: nosniff`, and SHOULD NOT relax `frame-ancestors`.
> Untrusted documents SHOULD be rendered inside a sandboxed `iframe` without
> `allow-same-origin`, so they cannot reach the origin's storage, cookies or
> DOM. The reference server (`tools/serve.js`) and the isolated viewer
> (`tools/visor.html`) implement this. The format itself provides no integrity
> mechanism: the optional signature (`tools/integridad.js`) is not part of the
> media type and is negotiated out of band.
>
> The columnar payload is decompressed by the document's runtime; implementations
> must bound the inflated output (the reference runtime caps it at 256 MiB).

## 4. Notas de uso

- **Sirve `.lwd` como `text/html; charset=utf-8`**, no como `application/lwd`:
  el contenido es HTML y el navegador debe renderizarlo. El tipo `application/lwd`
  identifica el **formato** para indexación, herramientas y `og:encodingFormat`,
  no el `Content-Type` de la respuesta (véase `docs/guia-despliegue.md` §1).
- Esta distinción debe quedar escrita en la spec antes de enviar el registro.

## 5. Pasos

1. Decidir `application/lwd` vs `application/vnd.livewebdoc` y unificar la spec.
2. Rellenar <https://www.iana.org/form/media-types> con la tabla de §2.
3. Registrar el número de solicitud en `docs/registro-de-verificacion.md`.
4. Actualizar `docs/guia-despliegue.md` y `spec-v0.md` con el tipo registrado.
