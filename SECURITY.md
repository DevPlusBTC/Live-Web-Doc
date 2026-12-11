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
  que un `.html`. No lo abras desde fuentes no confiables.
- **La CSP la pone el servidor.** `tools/serve.js` envía una CSP estricta;
  síguela en producción. En `file://` no hay CSP.
- **Las políticas son reglas de integridad, no una sandbox.** Se ejecutan en el
  mismo hilo y no protegen frente a código malicioso dentro del documento.
- **La procedencia es autodeclarada.** Describe el origen de los datos, pero no
  es una garantía criptográfica; la huella del contrato
  (`contractFingerprint`) solo detecta manipulaciones *después* de recibirlo.
- **El transporte de demostración no cifra.** El bus, HTTP y la carpeta
  compartida son demostraciones; cifra la capa que elijas en producción.

Los detalles técnicos están en la spec §17 y en
[`docs/guia-despliegue.md`](docs/guia-despliegue.md).
