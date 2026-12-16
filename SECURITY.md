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

## Gobernanza del desarrollo (rama `main`)

`main` está **protegida** en GitHub. La regla es exigible, no decorativa: se
aplica también a los administradores (`enforce_admins`), por lo que ni el
propietario puede saltársela.

| Control | Valor |
|---|---|
| Checks de estado requeridos | `Tests, auditoría y validación`, `e2e y WPT (chromium)`, `e2e y WPT (firefox)`, `e2e y WPT (webkit)`, `accesibilidad (WCAG 2.2 AA)` |
| Ramas al día antes de fusionar | sí (`strict`) |
| Aprobaciones requeridas | **0** (no se exigen; ver el límite 2) |
| Se aplica a administradores | sí |
| Force pushes | no |
| Borrado de la rama | no |

**Flujo obligatorio:** rama temática → PR → los cinco checks en verde → merge.
No hay push directo a `main`.

**Dos límites honestos,** porque el repositorio es personal (de usuario), no de
organización:

- GitHub sólo permite *restringir quién empuja* en repositorios de **organización**.
  En uno personal no se puede prohibir el push al propietario; lo que se exige de
  verdad son los **cinco checks**, y eso sí es un control real.
- **No se exige aprobación, y no por olvido.** Configurada a 1, bloquearía
  *todos* los merges: GitHub rechaza la autoaprobación
  (`Review Can not approve your own pull request`), y con una sola cuenta no hay
  nadie más que pueda aprobar. Una regla que bloquea el único camino no es un
  control, es un bloqueo. Para una revisión ajena de verdad hace falta una
  **segunda cuenta** con permiso de escritura; en cuanto exista, se sube a 1 y se
  deja de ver este aviso.

Por eso la carga de la prueba recae en la **CI**: cinco jobs independientes que
cubren tests, auditoría adversarial, WPT en tres motores, accesibilidad y
validación integral.

**Firma de commits:** activa por SSH. La clave `livewebdoc@arena`
(`SHA256:vPqDBLHOIoJDRUB3jBCEOwdfuBBKXJCEnhPDZl+i0iQ`) está registrada como
*signing key* en la cuenta y Git está configurado para firmar (`gpg.format ssh`,
`commit.gpgsign true`). GitHub marca los commits como **Verified**. La historia
anterior no puede firmarse retroactivamente: la garantía empieza en el primer
commit firmado.

Para reproducirlo en otro equipo:

```bash
git config --global gpg.format ssh
git config --global user.signingkey ~/.ssh/id_ed25519.pub
git config --global commit.gpgsign true
printf 'livewebdoc@arena %s\n' "$(cat ~/.ssh/id_ed25519.pub)" > ~/.ssh/allowed_signers
git config --global gpg.ssh.allowedSignersFile ~/.ssh/allowed_signers
git log --format="%h %G? %s"     # G = verificado
```

El `allowed_signers` no es para firmar, es para **verificar** en local; sin él
`%G?` sale `N` aunque el commit vaya firmado.
