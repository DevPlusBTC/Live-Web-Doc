/*!
 * LiveWebDoc — red local (Ola 3): suscripción empujada, streaming de fuentes
 * y sincronización CRDT entre pestañas, **sin servidor**.
 *
 * Script autónomo (UMD): window.LWDStream en el navegador, module.exports en Node.
 *
 * Tres piezas:
 *   1. `subscribe(colección, fn)`: recibe { collections, revision, rows } cuando
 *      cambia la colección (o todas, si se omite el nombre).
 *   2. `stream(colección, { pull, interval })`: una fuente viva que empuja filas
 *      periódicamente y las aplica con setData (gobernanza y CRDT incluidas).
 *   3. `sync({ channel })`: fusiona el documento con otras pestañas del mismo
 *      origen mediante BroadcastChannel (CRDT: convergente y sin servidor).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.LWDStream = factory();
  }
})(typeof self !== "undefined" ? self : globalThis, function () {
  "use strict";

  var TICK = 1000;

  function tieneBroadcastChannel() {
    return typeof BroadcastChannel !== "undefined";
  }

  function debounce(fn, ms) {
    var t = null;
    return function () {
      var args = arguments, self = this;
      if (t) clearTimeout(t);
      t = setTimeout(function () { t = null; fn.apply(self, args); }, ms);
    };
  }

  /**
   * Crea el hub de red de un documento.
   * @param {object} doc instancia de LiveWebDoc (núcleo).
   */
  function createHub(doc) {
    var unsus = [];
    var canal = null;
    var nombreCanal = null;
    var aplicandoRemoto = false;
    var envios = 0;
    // Anti-eco: no se reenvía un estado que el par ya fusionó. Sin esto, el
    // `debounce` posterior a cada fusión remota dispara un bucle infinito
    // A→B→A… (verificado: 11 envíos en 2 s entre nodos ya convergentes).
    var firmaRecibida = null;
    /* Firma canónica del estado: reutiliza la del núcleo, que ordena las
     * claves y excluye las estampas CRDT (LWD-AUD-006). */
    function firma(st) { return doc.stateSignature(st); }

    /* ---------------- 1. Suscripción empujada ---------------- */

    /**
     * @param {string|null} collection nombre o null para "todas".
     * @param {function} fn recibe { collections, revision, rows }.
     * @returns {function} cancela la suscripción.
     */
    function subscribe(collection, fn) {
      if (typeof collection === "function") { fn = collection; collection = null; }
      if (typeof fn !== "function") throw new Error("LWDStream: subscribe requiere un manejador.");
      function escuchar(payload) {
        var nombres = payload && payload.collections ? payload.collections : [];
        if (collection && nombres.indexOf(collection) === -1) return;
        // **Copia**, no la referencia viva: `doc.collection()` devuelve el array
        // interno y el núcleo lo muta con `push`, así que un consumidor que
        // guardara el payload vería su historial reescrito por inserts
        // posteriores (detectado por `tools/fuzz.js`).
        var filas = {};
        (collection ? [collection] : nombres).forEach(function (n) { filas[n] = doc.collection(n).slice(); });
        fn({ collections: nombres, revision: payload.revision, rows: filas });
      }
      var off = doc.onCollectionChange(escuchar);
      unsus.push(off);
      return off;
    }

    /* ---------------- 2. Streaming de fuentes ---------------- */

    /**
     * Una fuente viva: llama a `pull` y aplica el resultado con setData.
     * @returns handle { collection, runs, last, error, stop() }.
     */
    function stream(collection, opts) {
      opts = opts || {};
      var pull = opts.pull;
      if (typeof pull !== "function") throw new Error("LWDStream: la fuente requiere 'pull'.");
      var intervalo = typeof opts.interval === "number" && opts.interval > 0 ? opts.interval : TICK;
      var handle = { collection: collection, runs: 0, last: null, error: null, stopped: false };
      /* AUD-018 (P2): consultas solapadas. El intervalo no esperaba a que el
       * *pull* anterior terminara, así que una fuente lenta llegaba a tener dos
       * peticiones en vuelo y la respuesta **más vieja** podía escribir después
       * de la nueva (se pisaban). Sólo se permite una en vuelo. */
      var enCurso = false;

      function tick() {
        if (handle.stopped || enCurso) return;
        enCurso = true;
        Promise.resolve()
          .then(function () { return pull(handle); })
          .then(function (filas) {
            enCurso = false;
            if (handle.stopped) return;
            /* AUD-018 (P1-3): una respuesta que no es un array **no** vacía la
             * colección. Antes `Array.isArray(filas) ? filas : []` convertía un
             * `null`, un `{}` o un `undefined` en un borrado silencioso. */
            if (!Array.isArray(filas)) {
              throw new Error("LWDStream: la fuente devolvió " + (filas === null ? "null" : typeof filas) + " en lugar de un array de filas.");
            }
            doc.setData(collection, filas);
            handle.runs++;
            handle.last = new Date().toISOString();
          })
          .catch(function (e) {
            enCurso = false;
            handle.error = e && e.message ? e.message : String(e);
          });
      }

      if (opts.immediate !== false) tick();
      var t = setInterval(function () { if (!handle.stopped) tick(); }, intervalo);
      if (t && typeof t.unref === "function") t.unref(); // en Node, no retener el proceso
      handle.stop = function () { handle.stopped = true; clearInterval(t); };
      return handle;
    }

    /* ---------------- 3. Sincronización CRDT (BroadcastChannel) ---------------- */

    function enviarEstado() {
      if (!canal || aplicandoRemoto) return;
      var st = doc.snapshot();
      var dg = doc.stateDigest();
      if (dg.firma === firmaRecibida) return;      // el par ya tiene este estado
      firmaRecibida = dg.firma;
      envios++;
      try {
        canal.postMessage({ kind: "lwd", tipo: "state", nodeId: doc.nodeId, state: st });
      } catch (e) { /* canal cerrado */ }
    }

    /**
     * Fusiona con otras pestañas del mismo origen. Sin servidor.
     * @returns {object} handle { soportado, canal, mensajes, stop() }.
     */
    function sync(opts) {
      opts = opts || {};
      if (!tieneBroadcastChannel()) {
        return { soportado: false, canal: null, mensajes: 0, stop: function () {} };
      }
      if (!canal) {
        nombreCanal = opts.channel || (doc.meta && (doc.meta.name || doc.meta.title)) || "livewebdoc";
        canal = new BroadcastChannel(nombreCanal);
        canal.onmessage = function (ev) {
          var m = ev && ev.data;
          if (!m || m.kind !== "lwd" || !m.nodeId || m.nodeId === doc.nodeId) return;
          if (m.tipo === "hello") { enviarEstado(); return; }
          if (m.tipo !== "state" || !m.state) return;
          firmaRecibida = firma(m.state);
          aplicandoRemoto = true;
          try { doc.mergeState(m.state); } finally { aplicandoRemoto = false; }
        };
      }
      var handle = { soportado: true, canal: nombreCanal, stop: null };
      // El filtro es síncrono (un cambio remoto no debe re-programar el envío);
      // el debounce sólo retrasa la escritura del estado local.
      var off = doc.onCollectionChange(function () {
        if (aplicandoRemoto) return;
        enviarEstadoDebounced();
      });
      var enviarEstadoDebounced = debounce(enviarEstado, opts.debounce || 100);
      unsus.push(off);
      // Anuncio inicial: las otras pestañas responden con su estado.
      canal.postMessage({ kind: "lwd", tipo: "hello", nodeId: doc.nodeId });
      handle.stop = function () {
        off();
        if (canal) { try { canal.close(); } catch (e) { /* noop */ } canal = null; }
      };
      Object.defineProperty(handle, "mensajes", { get: function () { return envios; } });
      return handle;
    }

    function stats() {
      return { suscripciones: unsus.length, canal: nombreCanal, envios: envios, broadcast: tieneBroadcastChannel() };
    }

    return { subscribe: subscribe, stream: stream, sync: sync, stats: stats };
  }

  return { createHub: createHub, tieneBroadcastChannel: tieneBroadcastChannel };
});
