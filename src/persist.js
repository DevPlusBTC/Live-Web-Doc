/*!
 * LiveWebDoc — persistencia opcional en el navegador (Ola 2b).
 *
 * Guarda el estado serializado de un documento en el almacenamiento local:
 *  - IndexedDB cuando está disponible (por defecto; funciona sin COOP/COEP
 *    ni Workers).
 *  - Memoria (backend de emergencia) si no hay IndexedDB: no sobrevive a la
 *    recarga, pero permite que la API funcione sin errores.
 *
 * Script autónomo (UMD): window.LWDPersist en el navegador, module.exports en Node.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.LWDPersist = factory();
  }
})(typeof self !== "undefined" ? self : globalThis, function () {
  "use strict";

  var DB_NAME = "livewebdoc";
  var STORE = "documents";
  var VERSION = 1;

  var memory = {};

  function hasIndexedDB() {
    try {
      return typeof indexedDB !== "undefined" && indexedDB !== null;
    } catch (e) {
      return false;
    }
  }

  function backend() {
    return hasIndexedDB() ? "indexeddb" : "memory";
  }

  function openDB() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = function () {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error("IndexedDB no disponible")); };
      req.onblocked = function () { reject(new Error("IndexedDB bloqueado")); };
    });
  }

  function tx(db, mode, fn) {
    return new Promise(function (resolve, reject) {
      var t = db.transaction(STORE, mode);
      var store = t.objectStore(STORE);
      var req;
      try { req = fn(store); } catch (e) { reject(e); return; }
      // store.get() devuelve un IDBRequest; put/delete no entregan valor.
      if (req && typeof req === "object" && "result" in req && typeof req.onsuccess !== "undefined") {
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error || new Error("petición fallida")); };
      } else {
        Promise.resolve(req).then(resolve, reject);
      }
      t.oncomplete = function () { try { db.close(); } catch (e) { /* noop */ } };
      t.onerror = function () { try { db.close(); } catch (e) { /* noop */ } reject(t.error || new Error("transacción fallida")); };
      t.onabort = function () { try { db.close(); } catch (e) { /* noop */ } reject(t.error || new Error("transacción abortada")); };
    });
  }

  function idbSave(id, value) {
    return openDB().then(function (db) {
      return tx(db, "readwrite", function (store) { store.put(value, id); }).then(function () { db.close(); });
    });
  }

  function idbLoad(id) {
    return openDB().then(function (db) {
      return tx(db, "readonly", function (store) { return store.get(id); }).then(function (v) { db.close(); return v; });
    });
  }

  function idbRemove(id) {
    return openDB().then(function (db) {
      return tx(db, "readwrite", function (store) { store.delete(id); }).then(function () { db.close(); });
    });
  }

  function isQuotaError(err) {
    return !!err && (err.name === "QuotaExceededError" || /quota/i.test(String(err && err.message)));
  }

  /** Guarda una cadena (base64 del estado) con la clave `id`. */
  function save(id, value) {
    if (!id) return Promise.reject(new Error("LWDPersist: se necesita un 'id'."));
    if (hasIndexedDB()) {
      return idbSave(id, value).catch(function (err) {
        if (isQuotaError(err)) {
          throw new Error("LWDPersist: cuota de almacenamiento agotada para '" + id + "'.");
        }
        throw err;
      });
    }
    memory[id] = value;
    return Promise.resolve({ backend: "memory" });
  }

  /** Devuelve la cadena guardada o null. */
  function load(id) {
    if (!id) return Promise.reject(new Error("LWDPersist: se necesita un 'id'."));
    if (hasIndexedDB()) return idbLoad(id);
    return Promise.resolve(Object.prototype.hasOwnProperty.call(memory, id) ? memory[id] : null);
  }

  /** Borra el estado guardado. */
  function remove(id) {
    if (!id) return Promise.reject(new Error("LWDPersist: se necesita un 'id'."));
    if (hasIndexedDB()) return idbRemove(id);
    delete memory[id];
    return Promise.resolve();
  }

  /** ¿Hay almacenamiento persistente de verdad (no solo memoria)? */
  function isPersistent() {
    return hasIndexedDB();
  }

  return {
    save: save,
    load: load,
    remove: remove,
    backend: backend,
    isPersistent: isPersistent,
    DB_NAME: DB_NAME
  };
});
