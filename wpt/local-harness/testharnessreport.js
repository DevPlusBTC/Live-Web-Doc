/* Informe local de la suite: expone `window.__WPT_RESULTS__` y el resumen.
 * En WPT real este archivo lo proporciona el propio repo; aquí sólo envuelve el
 * `run()` del harness para publicar el resumen una vez terminada la cola. */
(function () {
  "use strict";
  window.__WPT_ERRORES__ = window.__WPT_ERRORES__ || [];
  function resumen() {
    var r = window.__WPT_RESULTS__ || [];
    var ok = r.filter(function (x) { return x.estado === "ok"; }).length;
    var mal = r.length - ok;
    var lineas = r.map(function (x) {
      return (x.estado === "ok" ? "ok  " : "FAIL") + " - " + x.nombre +
        (x.estado === "ok" ? "" : "\n      " + x.mensaje);
    });
    var texto = lineas.join("\n") + "\n\n" + r.length + " pruebas, " + mal + " fallos\n";
    console.log("LWD-WPT-RESULT " + JSON.stringify({ total: r.length, fallos: mal, resumen: texto }));
    window.__WPT_SUMMARY__ = { total: r.length, fallos: mal };
  }
  window.__WPT_RESULTS__ = [];
  window.__WPT_SUMMARY__ = { total: 0, fallos: 0 };

  /* Ejecuta la cola del harness (que ya contiene las pruebas del módulo
   * cargado) y, al terminar, resume. `__WPT_HARNESS_RUN__` lo define el harness. */
  window.__WPT_RUN__ = function () {
    return Promise.resolve(window.__WPT_QUEUE__)
      .then(function () { return window.__WPT_HARNESS_RUN__(); })
      .then(function () {
        resumen();
        return {
          resultados: window.__WPT_RESULTS__,
          errores: window.__WPT_ERRORES__,
          resumen: window.__WPT_SUMMARY__,
          /* Estado del harness (0 = OK, 1 = ERROR, 2 = TIMEOUT). El runner lo
           * cuenta como fallo cuando no es 0: una suite que expira con todos
           * los tests en PASS no puede declararse en verde. */
          status: window.__WPT_STATUS__ || { status: 0, message: "" }
        };
      });
  };
  /* No se ejecuta aquí: el módulo de prueba se importa después de este archivo.
   * El runner llama a `__WPT_RUN__` explícitamente tras cargarlo. */
})();
