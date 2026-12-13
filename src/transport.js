/*!
 * LiveWebDoc — transporte entre máquinas (Ola 3b), **sin backend propio**.
 *
 * El modelo CRDT es transport-agnóstico: `mergeState` acepta el estado de
 * cualquier origen. Este módulo ofrece tres adaptadores para mover ese estado:
 *
 *   1. `busHub(doc, { send | subscribe })`: un bus de mensajes inyectado.
 *      Es el contrato mínimo; WebSocket, WebRTC DataChannel, postMessage a un
 *      iframe o un backend propio son implementaciones de ese bus.
 *   2. `httpHub(doc, { baseURL, peers, publish })`: polling HTTP de **archivos
 *      estáticos** (funciona con cualquier hosting: GitHub Pages, S3, nginx).
 *      Publicar es opcional e inyectado (`publish(state)`), porque escribir
 *      requiere un bucket/WebDAV/POST ajeno: el estándar no impone uno.
 *   3. `fileHub(doc, { dir, peers })`: carpeta compartida (Node) para dos
 *      procesos en la misma máquina o mediante Dropbox/Syncthing/git.
 *
 * Script autónomo (UMD): window.LWDTransport en el navegador, module.exports en Node.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.LWDTransport = factory();
  }
})(typeof self !== "undefined" ? self : globalThis, function () {
  "use strict";

  var TICK = 1500;

  function debounce(fn, ms) {
    var t = null;
    return function () {
      var args = arguments, self = this;
      if (t) clearTimeout(t);
      t = setTimeout(function () { t = null; fn.apply(self, args); }, ms);
    };
  }

  function normalizarPeers(peers, doc) {
    var out = [];
    (peers || []).forEach(function (p) {
      var id = typeof p === "string" ? p : (p && p.nodeId);
      if (!id || id === doc.nodeId) return;
      if (out.indexOf(id) === -1) out.push(id);
    });
    return out;
  }

  function esMensaje(m, doc) {
    return !!(m && m.kind === "lwd" && m.nodeId && m.nodeId !== doc.nodeId);
  }

  /* ---------------- 1. Bus inyectado ---------------- */

  /**
   * Conecta el documento a un bus de mensajes. Sin servidor: el bus lo pone
   * quien llama (WebSocket, WebRTC, postMessage, un backend).
   * @param {object} doc instancia de LiveWebDoc.
   * @param {object} opts { send(msg), onMessage(fn) | subscribe(fn), interval }
   * @returns {object} handle { soportado, mensajes, envios, stop() }
   */
  function busHub(doc, opts) {
    opts = opts || {};
    var send = opts.send;
    var onMessage = opts.onMessage || opts.subscribe;
    if (typeof send !== "function") throw new Error("LWDTransport: el bus requiere 'send'.");
    if (typeof onMessage !== "function") throw new Error("LWDTransport: el bus requiere 'onMessage' o 'subscribe'.");

    var envios = 0, mensajes = 0, parado = false;
    // Anti-eco: no reenviar un estado que el par ya fusionó.
    var firmaRecibida = null;
    function firma(st) { return JSON.stringify(st.data); }

    function emitir() {
      if (parado) return;
      var st = doc.snapshot();
      var f = firma(st);
      if (f === firmaRecibida) return;
      firmaRecibida = f;
      envios += 1;
      try { send({ kind: "lwd", tipo: "state", nodeId: doc.nodeId, state: st }); }
      catch (e) { /* bus roto: el siguiente ciclo reintenta */ }
    }

    function recibir(m) {
      mensajes += 1;
      if (!esMensaje(m, doc)) return;
      if (m.tipo === "hello") { emitir(); return; }
      if (m.tipo !== "state" || !m.state) return;
      firmaRecibida = firma(m.state);
      doc.mergeState(m.state);
    }

    var emitirDebounced = debounce(emitir, opts.debounce || 100);
    var off = doc.onCollectionChange(function () {
      // Un estado recién fusionado tiene firma distinta del recibido, así que se
      // reenvía una vez y el par lo descarta por firma (anti-eco). Sin este
      // envío, dos nodos que arrancan a la vez no convergen: el primero en
      // saludar no llega a conocer el estado del segundo.
      emitirDebounced();
    });
    onMessage(recibir);

    // Anuncio inicial: los otros nodos responden con su estado.
    try { send({ kind: "lwd", tipo: "hello", nodeId: doc.nodeId }); } catch (e) { /* noop */ }

    var handle = {
      soportado: true,
      stop: function () {
        parado = true;
        off();
      }
    };
    Object.defineProperty(handle, "mensajes", { get: function () { return mensajes; } });
    Object.defineProperty(handle, "envios", { get: function () { return envios; } });
    return handle;
  }

  /* ---------------- 2. HTTP (archivos estáticos) ---------------- */

  function httpHub(doc, opts) {
    opts = opts || {};
    var base = (opts.baseURL || "").replace(/\/+$/, "");
    var peerIds = normalizarPeers(opts.peers, doc);
    var fetchImpl = opts.fetch || (typeof fetch === "function" ? fetch : null);
    var publish = typeof opts.publish === "function" ? opts.publish : null;
    var intervalo = typeof opts.interval === "number" && opts.interval > 0 ? opts.interval : TICK;

    if (!base) throw new Error("LWDTransport: 'baseURL' es obligatoria.");
    if (!peerIds.length) throw new Error("LWDTransport: 'peers' no puede estar vacío.");

    var estado = {
      soportado: !!fetchImpl,
      base: base,
      peers: peerIds,
      publicable: !!publish,
      lecturas: 0,
      envios: 0,
      error: null,
      parado: false
    };

    function urlDe(id) { return base + "/lwd-" + encodeURIComponent(id) + ".lwd.json"; }

    var firmaRecibida = null;
    function firma(st) { return JSON.stringify(st.data); }

    function emitir() {
      if (!publish || estado.parado) return;
      var st = doc.snapshot();
      if (firma(st) === firmaRecibida) return;   // los pares ya tienen este estado
      firmaRecibida = firma(st);
      estado.envios += 1;
      try {
        var r = publish(st);
        if (r && typeof r.catch === "function") r.catch(function (e) { estado.error = e && e.message ? e.message : String(e); });
      } catch (e) { estado.error = e && e.message ? e.message : String(e); }
    }

    function leer(id) {
      if (!fetchImpl) return Promise.resolve(null);
      return fetchImpl(urlDe(id), { cache: "no-store" })
        .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
        .then(function (state) {
          estado.lecturas += 1;
          firmaRecibida = firma(state);
          doc.mergeState(state);
          return state;
        })
        .catch(function (e) { estado.error = e && e.message ? e.message : String(e); return null; });
    }

    var aplicandoRemoto = false;
    var emitirDebounced = debounce(emitir, opts.debounce || 100);
    var off = doc.onCollectionChange(function () {
      if (aplicandoRemoto) return;      // síncrono: un remoto no re-programa el envío
      emitirDebounced();
    });

    // Primer barrido y polling.
    var encadenado = false;
    function barrido() {
      if (estado.parado) return;
      encadenado = true;
      peerIds.reduce(function (p, id) { return p.then(function () { return leer(id); }); }, Promise.resolve())
        .catch(function () { /* los errores ya se registraron por lectura */ })
        .then(function () { encadenado = false; });
    }
    // Al conectar, el nodo publica su estado: sus pares lo leerán en su barrido.
    if (publish) emitir();
    barrido();
    var t = setInterval(function () { if (!estado.parado && !encadenado) barrido(); }, intervalo);
    if (t && typeof t.unref === "function") t.unref();

    var handle = {
      get soportado() { return estado.soportado; },
      get base() { return estado.base; },
      get peers() { return estado.peers.slice(); },
      get publicable() { return estado.publicable; },
      get lecturas() { return estado.lecturas; },
      get envios() { return estado.envios; },
      get error() { return estado.error; },
      stop: function () { estado.parado = true; clearInterval(t); off(); }
    };
    return handle;
  }

  /* ---------------- 3. Carpeta compartida (Node) ---------------- */

  function fileHub(doc, opts) {
    opts = opts || {};
    if (typeof require !== "function") {
      return { soportado: false, error: "fileHub sólo está disponible en Node.", stop: function () {} };
    }
    var fs = require("fs");
    var path = require("path");
    var dir = opts.dir;
    if (!dir) throw new Error("LWDTransport: 'dir' es obligatorio.");
    var peerIds = normalizarPeers(opts.peers, doc);
    var intervalo = typeof opts.interval === "number" && opts.interval > 0 ? opts.interval : TICK;

    var estado = { soportado: true, dir: dir, peers: peerIds, lecturas: 0, envios: 0, error: null, parado: false };

    function ficheroDe(id) { return path.join(dir, "lwd-" + id + ".lwd.json"); }

    function emitir() {
      if (estado.parado) return;
      var st = doc.snapshot();
      if (firma(st) === firmaRecibida) return;   // los pares ya tienen este estado
      firmaRecibida = firma(st);
      estado.envios += 1;
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(ficheroDe(doc.nodeId), JSON.stringify(st), "utf8");
        // Marca de vida: permite pares pasivos que sólo leen.
        fs.writeFileSync(path.join(dir, "peers.json"), JSON.stringify({ nodeId: doc.nodeId, at: Date.now() }), "utf8");
      } catch (e) { estado.error = e && e.message ? e.message : String(e); }
    }

    function leer(id) {
      try {
        var txt = fs.readFileSync(ficheroDe(id), "utf8");
        var state = JSON.parse(txt);
        estado.lecturas += 1;
        firmaRecibida = firma(state);
        aplicandoRemoto = true;
        try { doc.mergeState(state); } finally { aplicandoRemoto = false; }
        return true;
      } catch (e) { return false; }
    }

    var aplicandoRemoto = false;
    var firmaRecibida = null;
    function firma(st) { return JSON.stringify(st.data); }
    var emitirDebounced = debounce(emitir, opts.debounce || 100);
    var off = doc.onCollectionChange(function () {
      if (aplicandoRemoto) return;      // síncrono: un remoto no re-programa el envío
      emitirDebounced();
    });

    emitir();
    for (var i = 0; i < peerIds.length; i++) leer(peerIds[i]);
    var t = setInterval(function () {
      if (estado.parado) return;
      for (var j = 0; j < peerIds.length; j++) leer(peerIds[j]);
    }, intervalo);
    if (t && typeof t.unref === "function") t.unref();

    return {
      get soportado() { return estado.soportado; },
      get dir() { return estado.dir; },
      get peers() { return estado.peers.slice(); },
      get lecturas() { return estado.lecturas; },
      get envios() { return estado.envios; },
      get error() { return estado.error; },
      stop: function () { estado.parado = true; clearInterval(t); off(); }
    };
  }

  /* ---------------- 4. Cifrado extremo a extremo ---------------- */

  /* Los tres adaptadores mueven el estado del documento. Sin cifrado, cualquiera
   * que vea el bus (o pueda escribir en la carpeta compartida) lee los datos.
   * Estas funciones cifran **antes de salir** y descifran **al llegar**, de modo
   * que el transporte da igual: WebSocket, WebRTC, polling HTTP o carpeta. */

  var ALG = "AES-GCM";
  var LONGITUD_IV = 12;      /* 96 bits, el recomendado para AES-GCM */

  function subtle() {
    var c = (typeof globalThis !== "undefined" && globalThis.crypto) || null;
    if (!c || !c.subtle) throw new Error("LWDTransport: el entorno no tiene WebCrypto (crypto.subtle).");
    return c.subtle;
  }

  function aBytes(texto) {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(texto);
    return new Uint8Array(Buffer.from(texto, "utf8"));
  }

  function aTexto(bytes) {
    if (typeof TextDecoder !== "undefined") return new TextDecoder().decode(bytes);
    return Buffer.from(bytes).toString("utf8");
  }

  function b64(bytes) {
    var s = "", i;
    for (i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return typeof Buffer !== "undefined" ? Buffer.from(bytes).toString("base64") : btoa(s);
  }

  function unb64(texto) {
    var s, i, out;
    if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(texto, "base64"));
    s = atob(texto); out = new Uint8Array(s.length);
    for (i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function aleatorio(n) {
    var c = (typeof globalThis !== "undefined" && globalThis.crypto) || null;
    if (!c || !c.getRandomValues) throw new Error("LWDTransport: no hay generador de aleatorios.");
    return c.getRandomValues(new Uint8Array(n));
  }

  /**
   * Deriva una clave AES-GCM-256 de una frase con PBKDF2-SHA256.
   * @param {string} passphrase frase o secreto compartido.
   * @param {string} [sal] sal; la misma en emisor y receptor.
   * @param {number} [iteraciones] por defecto 120000.
   * @returns {Promise<CryptoKey>}
   */
  function derivarClave(passphrase, sal, iteraciones) {
    return Promise.resolve().then(function () {
      var s = subtle();
      return s.importKey("raw", aBytes(passphrase || ""), { name: "PBKDF2" }, false, ["deriveKey"]);
    }).then(function (k) {
      return subtle().deriveKey(
        { name: "PBKDF2", salt: aBytes(sal || "livewebdoc"), iterations: iteraciones || 120000, hash: "SHA-256" },
        k, { name: ALG, length: 256 }, false, ["encrypt", "decrypt"]);
    });
  }

  /**
   * Cifra un valor (cualquiera que sea `JSON.stringify`-able) en un sobre
   * `base64(iv || cifrado)`. AES-GCM es autenticado: si el sobre se altera,
   * `descifrar` falla.
   * @returns {Promise<string>}
   */
  function cifrar(clave, valor) {
    /* Autenticado: si el sobre se altera, `descifrar` rechaza. */
    return Promise.resolve().then(function () {
      var iv = aleatorio(LONGITUD_IV);
      return subtle().encrypt({ name: ALG, iv: iv }, clave, aBytes(JSON.stringify(valor)))
        .then(function (buf) {
          var cuerpo = new Uint8Array(buf);
          var sobre = new Uint8Array(LONGITUD_IV + cuerpo.length);
          sobre.set(iv, 0);
          sobre.set(cuerpo, LONGITUD_IV);
          return b64(sobre);
        });
    });
  }

  /**
   * Descifra un sobre de `cifrar`. Lanza si está truncado o si la autenticidad
   * no se sostiene (datos alterados o clave distinta).
   * @returns {Promise<any>}
   */
  function descifrar(clave, texto) {
    /* Idem: rechaza en vez de lanzar, para poder encadenarse en un bus. */
    return Promise.resolve().then(function () {
      var todo = unb64(texto);
      if (todo.length <= LONGITUD_IV) throw new Error("LWDTransport: sobre cifrado truncado.");
      var iv = todo.subarray(0, LONGITUD_IV);
      var cuerpo = todo.subarray(LONGITUD_IV);
      return subtle().decrypt({ name: ALG, iv: iv }, clave, cuerpo)
        .then(function (buf) { return JSON.parse(aTexto(new Uint8Array(buf))); });
    });
  }

  /** `send` cifrado: enchufable en `busHub({ send })`. */
  function cifrarEnvio(clave, send) {
    return function (mensaje) {
      return cifrar(clave, mensaje).then(function (sobre) { return send(sobre); });
    };
  }

  /** `onMessage` con descifrado: enchufable en `busHub({ onMessage })`. */
  function cifrarRecepcion(clave, onMessage) {
    return function (fn) {
      onMessage(function (sobre) {
        descifrar(clave, sobre).then(fn, function () { /* sobre ajeno o corrupto: se descarta */ });
      });
    };
  }

  return {
    busHub: busHub, httpHub: httpHub, fileHub: fileHub, normalizarPeers: normalizarPeers,
    derivarClave: derivarClave, cifrar: cifrar, descifrar: descifrar,
    cifrarEnvio: cifrarEnvio, cifrarRecepcion: cifrarRecepcion
  };
});
