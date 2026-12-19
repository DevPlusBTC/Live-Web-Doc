# Evaluación humana de accesibilidad y experiencia (protocolo)

**Encargo:** AUD-017. **Fecha:** 17 de diciembre de 2026 (revisado el 18).
**Estado:** protocolo listo; **la ejecución requiere personas** (no puede
sustituirse por herramientas automáticas: lo que se evalúa es la experiencia
real de quien usa el documento). Es el **único criterio de AUD-019 que queda
pendiente de ejecución humana**; el resto (P1 con regresión, P2, CI, instalación
limpia y pentest ejecutado) está cubierto.

Las herramientas automáticas ya corren en CI y dan verde: `npm run audit:a11y`
(axe-core, WCAG 2.2 AA) **0 violaciones** en las 11 demos; `tests/a11y.test.js`
(9 casos) y los e2e de teclado, semántica y regiones vivas en Chromium. Este
protocolo cubre lo que axe no puede ver.

**Cobertura automatizable ejecutada en `arregla-caida-ci-029` (`0.2.9`,
2026-12-18):** `npm test` **331 · 329 · 0 fallos · 2 omitidos** · `npm run
audit:a11y` **0 violaciones** · `node tests/browser.test.js` **45/45** en Chromium
· `npm run wpt` **99/0** · `npm run validate` **97/0**.
Lo que **no** puede automatizarse: las tareas 1, 3, 5, 6, 7, 8 y 10 con personas
reales, y el SUS.

## 1. Quién participa

- **2–4 personas** sin conocimientos de programación, con perfiles distintos.
- **1 persona** con discapacidad (visual o de movilidad) que use su propia
  tecnología de apoyo (lector de pantalla, navegación por teclado, lupa).
- Edad, idioma y dispositivo variados (móvil, tableta, escritorio).

## 2. Material

- Las 11 demos de `examples/` servidas por `node tools/serve.js examples 8080`
  (o el visor `examples/visor.html`).
- Un `sismos.lwd` reducido a 200 filas para el resto de pruebas (el catálogo
  completo, 118.004 filas, no es manejable a mano).
- Cronómetro y hoja de registro por participante.

## 3. Tareas (escenarios)

| # | Tarea | Éxito |
|---|---|---|
| 1 | Abrir `informe.lwd` y decir cuántas filas tiene la colección `lecturas` | lo dice sin ayuda |
| 2 | En `catalogo.lwd`, filtrar por `magnitud >= 5` y leer el primero | filtra y lee |
| 3 | En `consultas.lwd`, cambiar un parámetro de la vista y ver el resultado | el resultado se actualiza |
| 4 | En `sismos.lwd`, leer la tabla de «últimos sismos» y ordenarla por magnitud | ordena y verifica |
| 5 | Recorrer `gobernanza.lwd` solo con teclado (Tab, Enter, flechas) | llega a todos los controles |
| 6 | Activar el lector de pantalla y navegar `red.lwd` | nombra tablas, botones y estados |
| 7 | Subir el zoom al 200 % y usar `escala.lwd` | no se pierde contenido ni contexto |
| 8 | Activar la actualización en vivo de `sismos.lwd` y esperar 60 s | el estado se anuncia sin confundir |
| 9 | Imprimir o exportar `procedencia.lwd` a PDF | la procedencia es legible |
| 10 | Encontrar la licencia y el autor del documento | los localiza |

## 4. Qué registrar por cada tarea

- **Tiempo** hasta completarla y **número de errores** (pulsaciones erróneas,
  correcciones, pedidos de ayuda).
- **SUS (System Usability Scale)**: 10 ítems, escala 1–5, al terminar.
- **Observaciones libres**: qué sorprendió, qué generó duda, qué se entendió mal.
- **Capturas** de los momentos de confusión.

## 5. Criterios de aceptación

- **≥ 8/10** tareas completadas sin ayuda por al menos la mitad de los
  participantes.
- **SUS ≥ 68** (media).
- **0 errores de accesibilidad graves**: ningún participante queda atrapado sin
  salida, ningún control es inalcanzable por teclado, ningún estado cambia sin
  anunciarse.
- **Toda** violación WCAG 2.2 AA detectada se corrige o se documenta con su
  justificación.

## 6. Entrega

Informe breve (Markdown o PDF) con: participantes, resultados por tarea, SUS,
hallazos (confirmados / sospechas), y las correcciones aplicadas. Se adjunta al
registro de verificación.
