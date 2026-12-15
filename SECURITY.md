# Seguridad

LiveWebDoc es un **formato de documento**, no una plataforma. Su modelo de
seguridad depende de que el documento se trate como lo que es: **código HTML**
que ejecuta un runtime inline.

## Versiones con soporte

| Versión | Estado |
|---|---|
| `0.2.x` | actual |
| `< 0.2` | sin soporte (pre-estándar; no se publicó) |

## Cómo reportar

**No abras un issue público** para una vulnerabilidad. Usa
[Report a vulnerability](https://github.com/DevPlusBTC/Live-Web-Doc/security/advisories/new)
(o la pestaña *Security → Report a vulnerability*). Incluye:

- Versión del runtime y, si aplica, del documento.
- Navegador y versión.
- Pasos para reproducir (un `.lwd` mínimo o un fragmento).
- Qué esperabas y qué ocurrió; impacto estimado.

## Qué esperar del modelo

- **Un `.lwd` es código.** Ejecuta el runtime inline y el HTML de `body`, igual
  que un `.html`. No lo abras desde fuentes no confiables. El `body` lo
  escribe quien crea el documento: trátalo como HTML de confianza.
- **La CSP va embebida en el documento** (`<meta http-equiv>`), de modo que
  también se aplica en `file://`; `tools/serve.js` la envía además como
  cabecera HTTP, con `frame-ancestors 'none'` (una directiva que `<meta>` no
  admite). **La CSP no es una sandbox**: permite `script-src 'unsafe-inline'`,
  que el runtime inline necesita, y no protege frente a HTML malicioso dentro
  del documento.
- **Las políticas son reglas de integridad, no una sandbox.** Se ejecutan en el
  mismo hilo y no protegen frente a código malicioso dentro del documento.
- **La procedencia es autodeclarada.** Describe el origen de los datos, pero no
  es una garantía criptográfica; la huella del contrato
  (`contractFingerprint`) solo detecta manipulaciones *después* de recibirlo.
- **El cifrado es opcional y por adaptador.** `src/transport.js` ofrece
  `cifrarEnvio`/`cifrarRecepcion` (AES-GCM-256 sobre PBKDF2-SHA256, con AAD y
  anti-replay), pero **no se activa solo**: hay que usarlo en el bus, el
  HTTP-polling o la carpeta compartida que elijas.
- **Firmar no es acreditar identidad.** `tools/integridad.js` firma el
  documento (modo `data-only` o `document-manifest`) e incrusta la clave
  pública. Quien firma también incrusta la clave, así que verificar con esa
  clave solo prueba que los datos no cambiaron; para afirmar la identidad del
  publicador, comprueba la clave por un canal externo y confiable.

La matriz completa de capacidades está en la spec §17.2 y en
[`docs/guia-despliegue.md`](docs/guia-despliegue.md).
