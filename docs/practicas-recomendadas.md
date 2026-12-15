# Prácticas recomendadas

Qué hacer — y qué no — al publicar, servir y citar un `.lwd`. No es un documento
normativo: es la experiencia reunida en la v0.2, con la evidencia que la sostiene.

## 1. Seguridad: un `.lwd` es código

Un `.lwd` ejecuta el runtime inline y el HTML de `body`. Hay que tratarlo como un
`.html`, no como un PDF.

- **Servir con CSP estricta.** `tools/serve.js` la pone; si montas el tuyo, copia
  la política (`default-src 'none'`, `object-src 'none'`, `frame-ancestors 'none'`,
  `base-uri 'none'`, `form-action 'none'`) y añade `nosniff`.
- **No abrir `.lwd` de fuentes no confiables.** Igual que no abres un `.html`
  adjunto.
- **El render no genera HTML:** las vistas usan `createElement` + `textContent`,
  así que un valor `<script>` se muestra como texto. No hay `eval` ni
  `new Function`. Aun así, el `body` del autor es HTML: revísalo antes de
  publicar.
- **No se exigen COOP/COEP ni Workers.** No los actives «por si acaso»: amplían la
  superficie sin aportar nada al modelo.

## 2. Privacidad

- **El archivo contiene los datos.** Si el dato es sensible, el `.lwd` lo es:
  no lo subas a un dominio público ni lo adjuntes sin más. La procedencia
  declarada no quita la obligación.
- **Nada sale del navegador por defecto.** Sin `connect`, sin analíticas, sin
  `fetch`. Si una vista usa una fuente externa, esa petición es tuya: declárala
  en `provenance` y en la CSP.
- **Si colaboras entre máquinas, cifra el estado.** `src/transport.js` lo hace con
  AES-GCM-256 antes de salir; sin eso, el bus o la carpeta comparten el estado en
  claro.
- **La persistencia es por origen.** IndexedDB de un dominio no se lee desde otro;
  no prometas sincronización entre dominios.

## 3. Citación

- **Cita el documento completo**, no la vista: `interaction.cite` del contrato
  está para eso. Un agente debe leer el contrato y respetarlo, no inventar.
- **Publica la procedencia con DOI o URL** cuando la fuente lo tenga, y declara lo
  que la fuente **no** cubre (`limitacion`). El caso real lo hace: las réplicas
  posteriores a un gran terremoto son un piso, no un censo.
- **No infieras lo que no está en las vistas.** `interaction.avoid` existe para
  declararlo; si el dato no está, la respuesta es «no está».
- **La procedencia es autodeclarada.** Si necesitas una garantía, firma los datos
  (`tools/integridad.js`, o `--document-manifest` para cubrir también las vistas
  y el runtime) y di que van firmados; para acreditar quién publica, comparte la
  clave pública por un canal externo.

## 4. Versionado

- **Un runtime lee documentos de versión ≤ la suya** y rechaza los mayores (spec
  §2.2). Publica `meta.version` y no lo subas sin pensar.
- **La única versión pública es 0.2.** No hay migración desde ninguna versión
  anterior: un documento de 0.1 no es un documento de LiveWebDoc.
- **El runtime es parte del documento.** Un `.lwd` lleva el runtime inline, así
  que no queda obsoleto al actualizar el visor; pero una implementación de 1.0
  podría no leer un documento que use sintaxis nueva.
- **Congela el subconjunto obligatorio** (spec §2.1) en lo que publicas: es lo
  único que las implementaciones tienen que soportar.

## 5. Publicación: lista de comprobación

- [ ] `.lwd` servido como `text/html; charset=utf-8` (un `.html` para doble clic).
- [ ] CSP estricta y `nosniff` + `X-Frame-Options`.
- [ ] Procedencia con DOI/licencia y las limitaciones de la fuente.
- [ ] Gobernanza declarada (`readOnly`, `required`, `unique`, `maxRows`).
- [ ] Contrato de agente con `cite` y `avoid`.
- [ ] Si el documento es grande, mapa de rangos y carga diferida pensados.
- [ ] Si colaboras, cifrado extremo a extremo.
- [ ] Verificado en Chromium, Firefox y WebKit (no en uno solo).

## 6. Qué no hacer

- No prometer «siempre más pequeño que JSON»: en subconjuntos pequeños el
  columnar **empata** con JSON+gzip; la ventaja crece con el número de filas.
- No prometer *streaming* de colecciones enormes: el documento es
  autocontenido; lo que hay es descarga parcial y carga diferida.
- No registrar un `.lwd` como «datos» en un catálogo sin revelar que es código.
- No versionar por fecha o por build: versiona por formato.
