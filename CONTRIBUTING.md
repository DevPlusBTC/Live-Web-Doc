# Contribuir a LiveWebDoc

Gracias por interesarte. Este repositorio es la **propuesta y la implementación
de referencia** de un formato de documento; la semántica está en
[`spec-v0.md`](spec-v0.md) y las decisiones de diseño se discuten antes de
implementarlas.

## Preparar el entorno

```bash
npm install
npm test          # 191 tests (node:test + jsdom)
npm run validate  # 72 comprobaciones: suites, contratos, enlaces, preview
```

Con navegadores reales:

```bash
npx playwright install chromium firefox webkit
node tests/browser.test.js http://127.0.0.1:8080/ chromium,firefox,webkit
```

## Reglas del código

- **`src/` no tiene dependencias en tiempo de ejecución.** Son scripts UMD
  autónomos (`core`, `codec`, `persist`, `stream`, `transport`, `lwd`).
- **`terser`, `jsdom` y `playwright` son sólo de desarrollo** (`devDependencies`).
- **Toda conducta tiene test.** Un cambio de semántica sin test no se fusiona.
- **La spec manda.** Si cambias la semántica del núcleo, actualiza `spec-v0.md`
  y los documentos de `docs/` en el mismo commit.
- **Dos implementaciones.** Si cambias el formato, refleja el cambio en
  `python/lwdpy` y verifica con `npm run cross:check`.
- **Sin sumideros:** nada de `innerHTML`, `document.write`, `eval` ni
  `new Function` en el render.

## Flujo

1. Abre un **issue** o una **discusión** antes de cambios grandes.
2. Rama desde `main`; un commit por cambio coherente.
3. `npm test` y `npm run validate` en verde (la CI los corre igual).
4. PR con contexto: qué cambia, por qué y cómo se verificó.

## Checklist del PR

- [ ] `npm test` pasa.
- [ ] `npm run validate` pasa.
- [ ] El cambio de formato tiene su reflejo en `python/lwdpy` y `cross:check`.
- [ ] La spec y las docs están al día.
- [ ] Sin dependencias nuevas en tiempo de ejecución.
