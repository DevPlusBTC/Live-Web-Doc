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

  /* Prefijo único: evita repetir la cadena en cada error (presupuesto de tamaño). */
  function lerr(m) { throw new Error("LWDTransport: " + m); }

  var TICK = 1500;

  function debounce(fn, ms) {
    var t = null;
    return function () {
      var args = arguments, self = this;
      if (t) clearTimeout(t);
      t = setTimeout(function () { t = null; fn.apply(self, args); }, ms);
    };
  }

  /* AUD-018 (P1-1): un `nodeId` es el nombre del fichero de estado en la
   * carpeta compartida. Sin este filtro, `nodeId = "x/../../tmp/otro/pwn"`
   * escribía `lwd-x/../../tmp/otro/pwn.lwd.json` **fuera** de `dir` (path
   * traversal). Se exigen tres cosas: identidad no vacía y acotada, sin
   * separadores ni unidad, y que `path.basename(id) === id` (no hay forma de
   * que `path.join` la reinterprete). */
  function idSeguro(id) {
    if (typeof id !== "string" || !id || id.length > 128) return false;
    if (id === "." || id === "..") return false;
    if (/[/\\\0]/.test(id)) return false;
    if (/^[A-Za-z]:/.test(id)) return false;
    return true;
  }

  function normalizarPeers(peers, doc) {
    var out = [];
    (peers || []).forEach(function (p) {
      var id = typeof p === "string" ? p : (p && p.nodeId);
      if (!id || id === doc.nodeId) return;
      if (!idSeguro(id)) return;              // AUD-018 (P1-1)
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
    if (typeof send !== "function") lerr("el bus requiere 'send'.");
    if (typeof onMessage !== "function") lerr("el bus requiere 'onMessage' o 'subscribe'.");

    var envios = 0, mensajes = 0, parado = false;
    // Anti-eco: no reenviar un estado que el par ya fusionó.
    var firmaRecibida = null;
    function firma(st) { return doc.stateSignature(st); }

    function emitir() {
      if (parado) return;
      var st = doc.snapshot();
      var dg = doc.stateDigest();
      if (dg.firma === firmaRecibida) return;   // los pares ya tienen este estado
      firmaRecibida = dg.firma;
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

    if (!base) lerr("'baseURL' es obligatoria.");
    if (!peerIds.length) lerr("'peers' no puede estar vacío.");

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
    function firma(st) { return doc.stateSignature(st); }

    function emitir() {
      if (!publish || estado.parado) return;
      var st = doc.snapshot();
      var dg = doc.stateDigest();
      if (dg.firma === firmaRecibida) return;   // los pares ya tienen este estado
      firmaRecibida = dg.firma;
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
    if (!dir) lerr("'dir' es obligatorio.");
    var peerIds = normalizarPeers(opts.peers, doc);
    var intervalo = typeof opts.interval === "number" && opts.interval > 0 ? opts.interval : TICK;

    var estado = { soportado: true, dir: dir, peers: peerIds, lecturas: 0, envios: 0, error: null, parado: false };
    var dirReal = path.resolve(dir);

    /* AUD-018 (P1-1): confinamiento en profundidad. `idSeguro` filtra los pares;
     * aquí se comprueba además que la ruta resultante **sigue dentro de `dir`**.
     * Si alguna de las dos defensas se relaja, la otra sigue en pie.
     *
     * AUD-019-01: el confinamiento textual no basta. `writeFileSync` **sigue los
     * enlaces simbólicos** que ya existan en la ruta, de modo que un par con
     * acceso de escritura a la carpeta podía apuntar `lwd-<id>.lwd.json` a un
     * fichero ajeno y el estado se escribía fuera. Ahora:
     *   - se rechaza cualquier ruta que sea un enlace (lectura y escritura);
     *   - se escribe en un temporal del mismo directorio y se renombra, que es
     *     atómico y **no** sigue el enlace de destino. */
    function esEnlace(ruta) {
      try { return fs.lstatSync(ruta).isSymbolicLink(); } catch (e) { return false; }
    }
    function ficheroDe(id) {
      var ruta = path.resolve(dir, "lwd-" + id + ".lwd.json");
      if (path.dirname(ruta) !== dirReal) {
        throw new Error("fileHub: identidad fuera del directorio ('" + id + "').");
      }
      if (esEnlace(ruta)) {
        throw new Error("fileHub: la ruta es un enlace simbólico ('" + id + "').");
      }
      return ruta;
    }
    /* Escritura atómica y sin seguir enlaces: el temporal vive en el mismo
     * directorio (confinado) y `rename` sustituye el enlace en vez de atravesarlo. */
    function escribirAtomico(ruta, datos) {
      var tmp = ruta + ".tmp-" + process.pid + "-" + Math.random().toString(36).slice(2);
      fs.writeFileSync(tmp, datos, "utf8");
      try { fs.renameSync(tmp, ruta); }
      catch (e) { try { fs.unlinkSync(tmp); } catch (x) { /* noop */ } throw e; }
    }

    function emitir() {
      if (estado.parado) return;
      var st = doc.snapshot();
      var dg = doc.stateDigest();
      if (dg.firma === firmaRecibida) return;   // los pares ya tienen este estado
      firmaRecibida = dg.firma;
      estado.envios += 1;
      try {
        /* La identidad propia también se confina: si el `nodeId` del documento
         * es una trayectoria, se informa del error en vez de escribir fuera. */
        if (!idSeguro(doc.nodeId)) throw new Error("fileHub: nodeId no es una identidad segura ('" + doc.nodeId + "').");
        fs.mkdirSync(dir, { recursive: true });
        escribirAtomico(ficheroDe(doc.nodeId), JSON.stringify(st));
        // Marca de vida: permite pares pasivos que sólo leen.
        escribirAtomico(path.join(dir, "peers.json"), JSON.stringify({ nodeId: doc.nodeId, at: Date.now() }));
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
    function firma(st) { return doc.stateSignature(st); }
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

  /* Parámetros de derivación. La sal NO tiene valor por defecto: una sal fija
     y pública no añade secreto al KDF. */
  var PBKDF2_MIN_ITER = 10000;
  var PBKDF2_MAX_ITER = 5000000;
  var PBKDF2_ITER = 120000;
  var LONGITUD_MINIMA_FRASE = 8;
  var SOBRE_V = 1;

  function subtle() {
    var c = (typeof globalThis !== "undefined" && globalThis.crypto) || null;
    if (!c || !c.subtle) lerr("el entorno no tiene WebCrypto (crypto.subtle).");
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
    if (!c || !c.getRandomValues) lerr("no hay generador de aleatorios.");
    return c.getRandomValues(new Uint8Array(n));
  }

  /**
   * Deriva una clave AES-GCM-256 de una frase con PBKDF2-SHA256.
   * @param {string} passphrase frase o secreto compartido.
   * @param {string} [sal] sal; la misma en emisor y receptor.
   * @param {number} [iteraciones] por defecto 120000.
   * @returns {Promise<CryptoKey>}
   */
  function derivarClave(passphrase, sal, iteraciones, opts) {
    opts = opts || {};
    return Promise.resolve().then(function () {
      var frase = typeof passphrase === "string" ? passphrase : "";
      var minima = typeof opts.longitudMinima === "number" ? opts.longitudMinima : LONGITUD_MINIMA_FRASE;
      if (!frase) lerr("la frase no puede estar vacía.");
      if (frase.length < minima) {
        lerr("la frase es demasiado corta (mínimo " + minima + " caracteres).");
      }
      if (typeof sal !== "string" || !sal.length) {
        lerr("la sal es obligatoria: sin valor por defecto, una sal fija y pública no añade secreto.");
      }
      var it = iteraciones || PBKDF2_ITER;
      if (!(it >= PBKDF2_MIN_ITER && it <= PBKDF2_MAX_ITER)) {
        lerr("iteraciones PBKDF2 fuera de rango (" + PBKDF2_MIN_ITER + ".." + PBKDF2_MAX_ITER + ").");
      }
      return subtle().importKey("raw", aBytes(frase), { name: "PBKDF2" }, false, ["deriveKey"])
        .then(function (k) {
          return subtle().deriveKey(
            { name: "PBKDF2", salt: aBytes(sal), iterations: it, hash: "SHA-256" },
            k, { name: ALG, length: 256 }, false, ["encrypt", "decrypt"]);
        });
    });
  }

  /** Sal aleatoria (base64, 16 bytes) para derivar una clave por documento/sesión. */
  function salAleatoria() {
    return b64(aleatorio(16));
  }

  /**
   * Cifra un valor (cualquiera que sea `JSON.stringify`-able) en un sobre
   * `base64(iv || cifrado)`. AES-GCM es autenticado: si el sobre se altera,
   * `descifrar` falla.
   * @returns {Promise<string>}
   */
  function cifrar(clave, valor, aad) {
    /* Autenticado: si el sobre se altera, `descifrar` rechaza. `aad` opcional
       vincula metadatos (emisor, sesión, número de mensaje) al ciphertext. */
    return Promise.resolve().then(function () {
      var iv = aleatorio(LONGITUD_IV);
      var params = { name: ALG, iv: iv };
      if (aad !== undefined && aad !== null) {
        params.additionalData = aBytes(typeof aad === "string" ? aad : JSON.stringify(aad));
      }
      return subtle().encrypt(params, clave, aBytes(JSON.stringify(valor)))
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
  function descifrar(clave, texto, aad) {
    /* Idem: rechaza en vez de lanzar, para poder encadenarse en un bus. */
    return Promise.resolve().then(function () {
      var todo = unb64(texto);
      if (todo.length <= LONGITUD_IV) lerr("sobre cifrado truncado.");
      var iv = todo.subarray(0, LONGITUD_IV);
      var cuerpo = todo.subarray(LONGITUD_IV);
      var params = { name: ALG, iv: iv };
      if (aad !== undefined && aad !== null) {
        params.additionalData = aBytes(typeof aad === "string" ? aad : JSON.stringify(aad));
      }
      return subtle().decrypt(params, clave, cuerpo)
        .then(function (buf) { return JSON.parse(aTexto(new Uint8Array(buf))); });
    });
  }

  /* AAD canónico de los metadatos del sobre: el orden de las claves es fijo
     para que emisor y receptor calculen la misma cadena. */
  function aadDeMeta(meta) {
    return JSON.stringify({ v: meta.v, n: meta.n, emisor: meta.emisor || null, sesion: meta.sesion || null });
  }

  /**
   * `send` cifrado: enchufable en `busHub({ send })`.
   * Sin opciones, emite el sobre `base64(iv || cifrado)` de `cifrar`.
   * Con `{ emisor, sesion }`, envuelve cada mensaje en un sobre versionado con
   * número de mensaje y los metadatos como AAD (anti-replay).
   */
  function cifrarEnvio(clave, send, opts) {
    opts = opts || {};
    if (!opts.sesion && !opts.emisor) {
      return function (mensaje) {
        return cifrar(clave, mensaje).then(function (sobre) { return send(sobre); });
      };
    }
    var n = typeof opts.contador === "number" ? opts.contador : 0;
    // Sin emisor declarado se toma el nodeId: sin identidad no hay autenticación.
    var base = { v: SOBRE_V, emisor: opts.emisor || opts.nodeId || null, sesion: opts.sesion || null };
    return function (mensaje) {
      var meta = { v: base.v, n: n++, emisor: base.emisor, sesion: base.sesion };
      return cifrar(clave, mensaje, aadDeMeta(meta)).then(function (datos) {
        return send(JSON.stringify({
          v: meta.v, n: meta.n, emisor: meta.emisor, sesion: meta.sesion, datos: datos
        }));
      });
    };
  }

  /**
   * `onMessage` con descifrado: enchufable en `busHub({ onMessage })`.
   * Con `{ sesion, ventana }`, verifica el sobre versionado: descarta repetidos
   * y mensajes fuera de la ventana anti-replay, y comprueba que los metadatos
   * (AAD) coinciden con los del sobre.
   */
  function cifrarRecepcion(clave, onMessage, opts) {
    opts = opts || {};
    if (!opts.sesion && !opts.emisor) {
      return function (fn) {
        onMessage(function (sobre) {
          descifrar(clave, sobre).then(fn, function () { /* sobre ajeno o corrupto: se descarta */ });
        });
      };
    }
    var ventana = typeof opts.ventana === "number" && opts.ventana > 0 ? opts.ventana : 1000;
    var vistos = [];
    var maxN = null;
    /* AUD-012 (H5): el número de mensaje iba sin validar. Un `n` negativo,
     * fraccionario o por encima de `Number.MAX_SAFE_INTEGER` hacía que
     * `maxN - ventana` o `n > maxN` se comportaran de forma imprevisible y que
     * la ventana anti-replay dejara de proteger. Sólo se admiten enteros no
     * negativos representables con exactitud. */
    function enteroSeguro(x) {
      return typeof x === "number" && isFinite(x) && Math.floor(x) === x && x >= 0 && x <= Number.MAX_SAFE_INTEGER;
    }
    /* AUD-013 (H9): el número se reservaba **antes** de descifrar, de modo que un
     * ciphertext inválido con `n` elevado ya movía `maxN` y dejaba fuera de
     * ventana a mensajes legítimos posteriores: envenenamiento de la ventana
     * anti-replay. Ahora el número pasa por un estado `pendientes` y sólo se
     * confirma si el descifrado autentica. La reserva sigue existiendo, porque
     * sin ella dos repetidos concurrentes del mismo `n` pasarían los dos. */
    var pendientes = [];
    function repetido(n) {
      if (maxN !== null && n <= maxN - ventana) return true;
      if (vistos.indexOf(n) !== -1) return true;
      return pendientes.indexOf(n) !== -1;
    }
    function registrar(n) {
      if (maxN === null || n > maxN) maxN = n;
      vistos.push(n);
      if (vistos.length > ventana) vistos.splice(0, vistos.length - ventana);
    }
    function confirmar(n) {
      var i = pendientes.indexOf(n);
      if (i !== -1) pendientes.splice(i, 1);
      registrar(n);
    }
    function soltar(n) {
      var i = pendientes.indexOf(n);
      if (i !== -1) pendientes.splice(i, 1);
    }
    return function (fn) {
      onMessage(function (texto) {
        var meta;
        try { meta = JSON.parse(texto); } catch (e) { return; }
        if (!meta || meta.v !== SOBRE_V || !enteroSeguro(meta.n) || typeof meta.datos !== "string") return;
        if (opts.sesion && meta.sesion !== opts.sesion) return;   // de otra sesión
        /* AUD-011: `emisor` iba en claro; se exige que coincida con el nodeId.
         * AUD-012 (H5): la comprobación era `meta.emisor && …`, de modo que un
         * emisor **ausente** pasaba. Si el llamador declara `nodeId`, el sobre
         * tiene que traer ese emisor: sin él no hay de quién autenticar. */
        if (opts.nodeId && meta.emisor !== opts.nodeId) return;
        if (repetido(meta.n)) return;                             // replay
        pendientes.push(meta.n);
        descifrar(clave, meta.datos, aadDeMeta(meta)).then(
          function (claro) { confirmar(meta.n); fn(claro); },
          function () { soltar(meta.n); /* sobre ajeno o corrupto: se descarta */ }
        );
      });
    };
  }

  return {
    busHub: busHub, httpHub: httpHub, fileHub: fileHub, normalizarPeers: normalizarPeers,
    derivarClave: derivarClave, salAleatoria: salAleatoria, cifrar: cifrar, descifrar: descifrar,
    cifrarEnvio: cifrarEnvio, cifrarRecepcion: cifrarRecepcion
  };
});
