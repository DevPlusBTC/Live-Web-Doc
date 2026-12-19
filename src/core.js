/*!
 * LiveWebDoc v0.2 — núcleo semántico (modelo documental reactivo + linaje + contrato de agente).
 * Este archivo es un script autónomo (UMD): funciona en el navegador (window.LiveWebDocCore)
 * y en Node (module.exports), sin dependencias.
 *
 * Semántica del núcleo:
 *  - La base de datos vive en memoria ("on flight"): es volátil y se reconstruye al recargar.
 *  - Las vistas se reevalúan de forma reactiva/incremental: solo las dependientes de los datos
 *    que cambiaron, en lotes transaccionales, con "early cutoff" (si el resultado no cambia,
 *    no se propaga).
 *  - Cada vista registra su procedencia (linaje) a partir del grafo de dependencias.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.LiveWebDocCore = factory();
  }
})(typeof self !== "undefined" ? self : globalThis, function () {
  "use strict";

  var FORMAT = "livewebdoc";
  var VERSION = "0.2";
  /* Versión del protocolo de replicación. Cambia cuando cambia la forma de
   * serializar o fusionar el estado; la firma canónica la incluye. */
  var PROTOCOLO = 1;

  /* Versionado del documento (P0): el runtime es la versión de la spec que
   * implementa. Un documento con versión mayor no se puede garantizar, así que
   * se rechaza con un error claro; uno menor sí se lee (compatibilidad atrás). */
  function parseSemver(v) {
    var p = String(v == null ? "" : v).split(".");
    return [parseInt(p[0], 10) || 0, parseInt(p[1], 10) || 0, parseInt(p[2], 10) || 0];
  }
  function versionMenorOIgual(a, b) {
    var x = parseSemver(a), y = parseSemver(b);
    for (var i = 0; i < 3; i++) { if (x[i] !== y[i]) return x[i] < y[i]; }
    return true;
  }

  /* ------------------------------------------------------------------ *
   *  Utilidades
   * ------------------------------------------------------------------ */

  function isPlainObject(v) {
    return v !== null && typeof v === "object" && !Array.isArray(v);
  }

  /* AUD-018 (P2): defineProperty en vez de `obj[clave] = valor`. Con claves
   * dinámicas que vienen de los datos (`"__proto__"`, `"constructor"`,
   * `"prototype"`), la asignación simple invoca el setter heredado: la clave se
   * pierde o contamina el prototipo. Se usa para todo mapa interno con claves
   * de usuario (índices, estampas, resultados de proyección). */
  function setOwn(obj, clave, valor) {
    Object.defineProperty(obj, clave, {
      value: valor, enumerable: true, configurable: true, writable: true
    });
    return obj;
  }

  /* La lectura simétrica: `obj["__proto__"]` devuelve el prototipo heredado en
   * vez de la clave propia, así que un mapa con esa clave parecía vacío. */
  function getOwn(obj, clave) {
    return Object.prototype.hasOwnProperty.call(obj, clave) ? obj[clave] : undefined;
  }

  function deepClone(v) {
    if (Array.isArray(v)) return v.map(deepClone);
    if (isPlainObject(v)) {
      var out = {};
      for (var k in v) {
        if (!Object.prototype.hasOwnProperty.call(v, k)) continue;
        // defineProperty (en vez de `out[k] =`) para que una clave "__proto__"
        // de los datos se guarde como propiedad propia y no toque el prototipo.
        Object.defineProperty(out, k, {
          value: deepClone(v[k]), enumerable: true, configurable: true, writable: true
        });
      }
      return out;
    }
    return v;
  }

  /** Mezcla dos filas sin pasar por el setter de `__proto__`. */
  function mergeRow(base, patch) {
    var out = deepClone(base);
    Object.keys(patch || {}).forEach(function (k) {
      Object.defineProperty(out, k, {
        value: deepClone(patch[k]), enumerable: true, configurable: true, writable: true
      });
    });
    return out;
  }

  function equal(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function stableStringify(v) {
    if (Array.isArray(v)) return "[" + v.map(stableStringify).join(",") + "]";
    if (isPlainObject(v)) {
      var keys = Object.keys(v).sort();
      return "{" + keys.map(function (k) { return JSON.stringify(k) + ":" + stableStringify(v[k]); }).join(",") + "}";
    }
    return JSON.stringify(v);
  }

  /* Fila canónica: sólo ordena las claves. Las estampas CRDT viven en
   * `doc.crdt`, nunca en la fila, así que un campo llamado `crdt` es **dato**
   * del usuario y debe firmarse como cualquier otro (eliminarlo haría que dos
   * filas distintas firmaran igual y el anti-eco podría saltarse un envío).
   * Sin este orden, dos estados con el mismo contenido pero distinto orden de
   * propiedades producían firmas distintas (LWD-AUD-006). */
  function filaCanonica(f) {
    if (!isPlainObject(f)) return f;
    var o = {};
    Object.keys(f).sort().forEach(function (k) { setOwn(o, k, f[k]); });
    return o;
  }

  /**
   * Firma canónica del estado replicado (LWD-AUD-006). Identifica el contenido
   * de los datos (colecciones, filas, valores) y el protocolo; excluye las
   * estampas CRDT, el `nodeId` y la revisión local, que dependen del historial
   * de cada réplica. Dos copias del mismo estado firman igual sea cual sea el
   * orden de las propiedades **y de las filas**: las filas se ordenan por su
   * forma canónica, porque el orden del array no es parte del contenido. Sin
   * eso, dos réplicas convergentes con claves de texto firmaban distinto (el
   * `merge` deja el array en orden de inserción) y el anti-eco no se
   * estabilizaba. Sirve para el anti-eco; **no** es autenticación.
   * @returns {string} firma canónica en UTF-8.
   */
  LiveWebDoc.prototype.stateSignature = function (otro) {
    var fuente = arguments.length && otro ? otro : this;
    var pol = fuente._policies || {};
    // Se ensambla la cadena a mano (en lugar de `stableStringify` sobre el
    // objeto) para ordenar las filas **sin** serializarlas dos veces.
    var partes = Object.keys(fuente.data).sort().map(function (n) {
      var ex = !!(pol[n] && pol[n].noExport);
      var filas = (fuente.data[n] || []).map(function (f) {
        return stableStringify(filaCanonica(f));
      }).sort();   // `sort()` de cadenas: unidades de código UTF-16, como Python
      return JSON.stringify(n) + ":{\"excluida\":" + (ex ? "true" : "false")
        + ",\"filas\":[" + filas.join(",") + "]}";
    });
    return "{\"data\":{" + partes.join(",") + "},\"protocolo\":" + PROTOCOLO + "}";
  };

  /** Huella del mensaje: firma del contenido + revisión local (metadata aparte). */
  LiveWebDoc.prototype.stateDigest = function () {
    return { firma: this.stateSignature(), revision: this._revision };
  };

  /** Revisión local: se transporta aparte de la firma (depende del historial). */
  LiveWebDoc.prototype.stateRevision = function () { return this._revision; };

  /* ------------------------------------------------------------------ *
   *  CRDT: reloj lógico + últimas-escrituras por campo (Ola 3)
   *
   *  Cada campo de cada fila lleva una estampa { l, w, n }:
   *    l = reloj de Lamport (orden causal), w = reloj de pared (desempate),
   *    n = identificador del nodo (desempate determinista).
   *  La fusión es el "máximo" por estampa, campo a campo: conmutativa,
   *  asociativa e idempotente, de modo que todas las réplicas convergen.
   *  Las borranzas son tumbas con su propia estampa.
   * ------------------------------------------------------------------ */

  function makeNodeId() {
    try {
      if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
    } catch (e) { /* contexto no seguro */ }
    return "n-" + Math.random().toString(36).slice(2) + "-" + Date.now().toString(36);
  }

  /** Reloj lógico Lamport con desempate por reloj de pared. */
  function createStamper(nodeId) {
    var lamport = 0;
    return {
      node: nodeId,
      now: function () {
        lamport += 1;
        return { l: lamport, w: Date.now(), n: nodeId };
      },
      /** Incorpora una estampa ajena para que la siguiente sea posterior. */
      observe: function (stamp) {
        if (!stamp) return;
        if (typeof stamp.l === "number" && stamp.l > lamport) lamport = stamp.l;
      }
    };
  }

  /** Orden total de estampas: l, luego w, luego n. Devuelve >0 si a vence a b. */
  function cmpStamp(a, b) {
    if (!a && !b) return 0;
    if (!a) return -1;
    if (!b) return 1;
    if (a.l !== b.l) return a.l > b.l ? 1 : -1;
    if (a.w !== b.w) return a.w > b.w ? 1 : -1;
    var an = String(a.n || ""), bn = String(b.n || "");
    if (an !== bn) return an > bn ? 1 : -1;
    return 0;
  }

  function maxStamp(a, b) { return cmpStamp(a, b) >= 0 ? a : b; }

  /** Índice de filas por la clave declarada. */
  function indexBy(rows, key) {
    var out = {};
    (rows || []).forEach(function (row) {
      if (row == null) return;
      var k = row[key];
      if (k !== undefined && k !== null) setOwn(out, String(k), row);
    });
    return out;
  }

  /**
   * Fusiona una fila entre dos réplicas, campo a campo.
   * Devuelve la fila resultante, sus estampas y si está viva.
   */
  /* Define una clave **como propiedad propia**, sin pasar por el setter de
   * `__proto__`. AUD-019-02: `row["__proto__"] = v` sobre un objeto normal no
   * crea la clave (cambia el prototipo o se ignora), así que un campo llamado
   * `__proto__` se perdía en la fusión. */
  function ponerCampo(obj, clave, valor) {
    Object.defineProperty(obj, clave, {
      value: valor, enumerable: true, configurable: true, writable: true
    });
  }

  function mergeCrdtRow(rowA, staA, rowB, staB) {
    var campos = {};
    if (rowA) Object.keys(rowA).forEach(function (f) { ponerCampo(campos, f, true); });
    if (rowB) Object.keys(rowB).forEach(function (f) { ponerCampo(campos, f, true); });

    var stamps = {};
    var row = {};
    Object.keys(campos).forEach(function (f) {
      var sa = staA && staA.fields[f];
      var sb = staB && staB.fields[f];
      var c = cmpStamp(sa, sb);
      if (c >= 0 && rowA && rowA[f] !== undefined) { ponerCampo(row, f, rowA[f]); ponerCampo(stamps, f, sa); }
      else if (rowB && rowB[f] !== undefined) { ponerCampo(row, f, rowB[f]); ponerCampo(stamps, f, sb); }
    });

    var del = maxStamp(staA && staA.del, staB && staB.del) || null;
    var viva = true;
    if (del) {
      viva = false;
      Object.keys(stamps).forEach(function (f) { if (cmpStamp(stamps[f], del) > 0) viva = true; });
    }
    return { row: row, stamps: stamps, del: viva ? null : del, alive: viva };
  }

  /* ------------------------------------------------------------------ *
   *  Operadores de consulta
   * ------------------------------------------------------------------ */

  /* Convierte un patrón LIKE (% = cualquier secuencia, _ = un carácter) en una
   * expresión regular anclada. Los demás metacaracteres se escapan: el patrón
   * del autor nunca se evalúa como regex (p. ej. ".*" es literal). */
  function likeToRegExp(patron) {
    var src = String(patron);
    var out = "";
    for (var i = 0; i < src.length; i++) {
      var c = src[i];
      if (c === "%") out += ".*";
      else if (c === "_") out += ".";
      else out += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
    return new RegExp("^" + out + "$");
  }

  var OPERATORS = {
    "==": function (a, b) { return a === b; },
    "!=": function (a, b) { return a !== b; },
    ">": function (a, b) { return a > b; },
    ">=": function (a, b) { return a >= b; },
    "<": function (a, b) { return a < b; },
    "<=": function (a, b) { return a <= b; },
    "in": function (a, b) { return Array.isArray(b) && b.indexOf(a) !== -1; },
    "notIn": function (a, b) { return Array.isArray(b) && b.indexOf(a) === -1; },
    "contains": function (a, b) { return typeof a === "string" && a.indexOf(b) !== -1; },
    "startsWith": function (a, b) { return typeof a === "string" && a.indexOf(b) === 0; },
    "endsWith": function (a, b) {
      return typeof a === "string" && a.length >= b.length && a.slice(a.length - b.length) === b;
    },
    "between": function (a, b) { return Array.isArray(b) && b.length === 2 && a >= b[0] && a <= b[1]; },
    "like": function (a, b) { return typeof a === "string" && likeToRegExp(b).test(a); },
    "isNull": function (a, b) { return b ? a === null || a === undefined : a !== null && a !== undefined; },
    "isNotNull": function (a) { return a !== null && a !== undefined; },
    "ieq": function (a, b) {
      return typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
    }
  };

  function matchWhere(row, where) {
    if (!where) return true;
    if (Array.isArray(where.$and)) return where.$and.every(function (w) { return matchWhere(row, w); });
    if (Array.isArray(where.$or)) return where.$or.some(function (w) { return matchWhere(row, w); });
    if (Array.isArray(where.$nor)) return !where.$nor.some(function (w) { return matchWhere(row, w); });
    if (where.$not) return !matchWhere(row, where.$not);

    for (var field in where) {
      if (!Object.prototype.hasOwnProperty.call(where, field)) continue;
      if (field === "$and" || field === "$or" || field === "$not" || field === "$nor") continue;
      var expected = where[field];
      var actual = row[field];
      if (isPlainObject(expected)) {
        for (var op in expected) {
          if (!Object.prototype.hasOwnProperty.call(expected, op)) continue;
          var fn = OPERATORS[op];
          if (!fn) throw new Error("Operador no soportado: " + op);
          if (!fn(actual, expected[op])) return false;
        }
      } else {
        if (actual !== expected) return false;
      }
    }
    return true;
  }

  /* ------------------------------------------------------------------ *
   *  Proyección y agregación
   * ------------------------------------------------------------------ */

  function aggregateFn(name, values) {
    var nums = values.filter(function (v) { return typeof v === "number" && !isNaN(v); });
    switch (name) {
      case "sum": return nums.reduce(function (a, b) { return a + b; }, 0);
      case "count": return values.length;
      case "avg": return nums.length ? nums.reduce(function (a, b) { return a + b; }, 0) / nums.length : null;
      case "min": return nums.length ? Math.min.apply(null, nums) : null;
      case "max": return nums.length ? Math.max.apply(null, nums) : null;
      case "first": return values.length ? values[0] : null;
      case "last": return values.length ? values[values.length - 1] : null;
      case "countDistinct": {
        // Cuenta null como un valor distinto: en un documento vivo, "sin región"
        // es un valor observable y la demo la muestra. (SQL lo ignoraría.)
        var vistos = new Set();
        values.forEach(function (v) { vistos.add(v); });
        return vistos.size;
      }
      case "median": {
        if (!nums.length) return null;
        var orden = nums.slice().sort(function (a, b) { return a - b; });
        var mitad = Math.floor(orden.length / 2);
        return orden.length % 2 ? orden[mitad] : (orden[mitad - 1] + orden[mitad]) / 2;
      }
      default: throw new Error("Agregación no soportada: " + name);
    }
  }

  function selectItems(select) {
    if (!select) return [];
    return select.map(function (item) {
      if (typeof item === "string") return { kind: "field", field: item, alias: item };
      if (isPlainObject(item)) {
        var alias = Object.keys(item)[0];
        var spec = item[alias];
        if (isPlainObject(spec) && spec.fn) {
          return { kind: "aggregate", alias: alias, fn: spec.fn, field: spec.field || "*" };
        }
        return { kind: "field", field: alias, alias: alias };
      }
      throw new Error("Select inválido: " + JSON.stringify(item));
    });
  }

  function projectRow(row, items) {
    var out = {};
    items.forEach(function (it) {
      if (it.kind === "field") setOwn(out, it.alias, row[it.field]);
      else setOwn(out, it.alias, aggregateFn(it.fn, [row[it.field]]));
    });
    return out;
  }

  function aggregateRows(rows, groupBy, items) {
    var groups = new Map();
    var keys = groupBy || [];
    rows.forEach(function (row) {
      var k = stableStringify(keys.map(function (f) { return row[f]; }));
      if (!groups.has(k)) groups.set(k, { row: row, list: [] });
      groups.get(k).list.push(row);
    });
    var out = [];
    groups.forEach(function (g) {
      var o = {};
      keys.forEach(function (f) { setOwn(o, f, g.row[f]); });
      items.forEach(function (it) {
        if (it.kind === "field") {
          if (keys.indexOf(it.field) === -1) {
            throw new Error("En una vista agrupada, el campo '" + it.field + "' debe estar en groupBy.");
          }
          setOwn(o, it.alias, g.row[it.field]);
        } else {
          var values = it.field === "*" ? g.list.map(function () { return 1; }) : g.list.map(function (r) { return r[it.field]; });
          setOwn(o, it.alias, aggregateFn(it.fn, values));
        }
      });
      out.push(o);
    });
    return out;
  }

  /* Deduplica tras la proyección: la clave es la fila ya proyectada, de modo que
   * "select:['region']" con "distinct:true" deja una fila por región. */
  function dedupeRows(rows) {
    var vistos = new Set();
    return rows.filter(function (r) {
      var k = stableStringify(r);
      if (vistos.has(k)) return false;
      vistos.add(k);
      return true;
    });
  }

  function orderByRows(rows, orderBy) {
    if (!orderBy) return rows;
    var list = orderBy.map(function (o) {
      if (typeof o === "string") return { field: o, dir: "asc" };
      return { field: o.field, dir: o.dir || "asc" };
    });
    return rows.slice().sort(function (a, b) {
      for (var i = 0; i < list.length; i++) {
        var f = list[i].field, dir = list[i].dir === "desc" ? -1 : 1;
        var av = a[f], bv = b[f];
        if (av === bv) continue;
        if (av === null || av === undefined) return 1;
        if (bv === null || bv === undefined) return -1;
        return av > bv ? dir : -dir;
      }
      return 0;
    });
  }

  /* ------------------------------------------------------------------ *
   *  LiveWebDoc
   * ------------------------------------------------------------------ */

  function LiveWebDoc(input, options) {
    input = input || {};
    options = options || {};
    this.format = FORMAT;
    this.version = input.version || VERSION;
    if (!versionMenorOIgual(this.version, VERSION)) {
      throw new Error("LiveWebDoc: el documento declara la versión " + this.version +
        " y este runtime sólo garantiza hasta la " + VERSION + ".");
    }
    this.schema = isPlainObject(input.schema) ? input.schema : { collections: {} };
    this.data = isPlainObject(input.data) ? deepClone(input.data) : {};
    this.provenance = isPlainObject(input.provenance) ? deepClone(input.provenance) : {};
    this.meta = isPlainObject(input.meta) ? deepClone(input.meta) : {};
    this._policies = normalizePolicies(input.policies || this.meta.policies || {});
    // CRDT (Ola 3): sólo colecciones con `crdt: true` mantienen estampas.
    // La identidad del nodo viene del snapshot o de `options.nodeId`.
    this.nodeId = input.nodeId || options.nodeId || makeNodeId();
    this.hlc = createStamper(this.nodeId);
    this.crdt = isPlainObject(input.crdt) ? deepClone(input.crdt) : {};
    this.views = new Map();
    this._dirty = new Set();
    this._cache = new Map();
    this._computing = new Set();
    this._revision = 0;
    this._listeners = new Set();
    this._colListeners = new Set();
    this._batch = 0;
    // Colecciones tocadas dentro del lote actual: el lote es transaccional, así
    // que `onCollectionChange` se notifica una sola vez al commit (o al
    // rollback), no por cada operación intermedia.
    this._batchCols = new Set();

    var self = this;
    (input.views || []).forEach(function (v) { self.registerView(v); });

    // La retención declarada se aplica a los datos ya cargados en el documento.
    var self2 = this;
    Object.keys(this._policies).forEach(function (name) {
      var pol = self2._policies[name];
      if (pol.retention && self2.data[name]) {
        self2.data[name] = applyRetention(self2.data[name], pol);
      }
    });

    // CRDT: los datos cargados conservan sus estampas si las traen; si no,
    // se generan. El reloj se adelanta con las estampas recibidas.
    this._observeCrdt(this.crdt);
    var self3 = this;
    Object.keys(this.data).forEach(function (n) {
      if (!self3._isCrdt(n)) return;
      if (!self3.crdt[n]) self3.crdt[n] = { key: self3._keyOf(n), rows: {} };
      self3.data[n].forEach(function (r) {
        var k = r[self3._keyOf(n)];
        if (k === undefined || k === null) return;
        if (!self3.crdt[n].rows[String(k)]) self3._stampRow(n, k, r);
      });
    });
  }

  /* ---------------- Vistas ---------------- */

  LiveWebDoc.prototype.registerView = function (def) {
    if (!def || !def.name) throw new Error("La vista requiere 'name'.");
    // Se admite tanto la forma plana {name, from, select, ...} como la anidada
    // {name, definition: {from, select, ...}} que produce el empaquetador.
    if (def.definition && !def.from) def = Object.assign({}, def, def.definition);
    if (!def.from && !def.fromView) throw new Error("La vista '" + def.name + "' requiere 'from' o 'fromView'.");
    this.views.set(def.name, def);
    this._dirty.add(def.name);
    return this;
  };

  LiveWebDoc.prototype.unregisterView = function (name) {
    this.views.delete(name);
    this._cache.delete(name);
    this._dirty.delete(name);
  };

  LiveWebDoc.prototype.viewNames = function () {
    return Array.from(this.views.keys());
  };

  /* ---------------- Gobernanza ejecutable ---------------- */

  var TYPE_CHECKS = {
    string: function (v) { return typeof v === "string"; },
    number: function (v) { return typeof v === "number" && isFinite(v); },
    integer: function (v) { return typeof v === "number" && isFinite(v) && Math.floor(v) === v; },
    boolean: function (v) { return typeof v === "boolean"; },
    date: function (v) { return typeof v === "string" && !isNaN(Date.parse(v)); },
    array: function (v) { return Array.isArray(v); },
    object: function (v) { return isPlainObject(v); }
  };

  /* `extends Error` y no la artesanal `prototype = Object.create(Error.prototype)`:
   * WPT comprueba que una aserción lance un *subtipo* de `Error` recorriendo la
   * cadena de prototipos en busca del constructor `Error`. Con la forma
   * artesanal, la cadena es `PolicyError.prototype -> Error.prototype` y el
   * constructor `Error` nunca aparece, así que `assert_throws_js` del harness
   * real lo rechaza ("is not an Error subtype"). */
  function PolicyError(code, collection, detail) {
    this.name = "PolicyError";
    this.code = code;
    this.collection = collection;
    this.detail = detail;
    this.message = "LiveWebDoc · política [" + code + "] en '" + collection + "': " + detail;
  }
  PolicyError.prototype = Object.create(Error.prototype);
  PolicyError.prototype.constructor = PolicyError;
  // `PolicyError` es un subtipo real de `Error` (su cadena de prototipos
  // contiene el constructor `Error`), como exigen los asserts de WPT.
  Object.setPrototypeOf(PolicyError, Error);
  Object.setPrototypeOf(PolicyError.prototype, Error.prototype);

  function normalizePolicies(p) {
    var out = {};
    if (!isPlainObject(p)) return out;
    Object.keys(p).forEach(function (name) {
      var pol = p[name];
      if (!isPlainObject(pol)) return;
      out[name] = {
        readOnly: !!pol.readOnly,
        immutable: !!pol.immutable,
        required: Array.isArray(pol.required) ? pol.required.slice() : [],
        types: isPlainObject(pol.types) ? Object.assign({}, pol.types) : {},
        unique: Array.isArray(pol.unique) ? pol.unique.slice() : [],
        maxRows: typeof pol.maxRows === "number" && pol.maxRows > 0 ? pol.maxRows : null,
        crdt: !!pol.crdt,
        retention: isPlainObject(pol.retention) ? {
          field: pol.retention.field || null,
          maxDays: typeof pol.retention.maxDays === "number" ? pol.retention.maxDays : null,
          before: pol.retention.before || null
        } : null,
        noExport: !!pol.noExport
      };
    });
    return out;
  }

  function checkRowTypes(pol, row) {
    var violations = [];
    var types = pol.types || {};
    Object.keys(types).forEach(function (field) {
      var v = row[field];
      if (v === undefined || v === null) return; // requerido se valida aparte
      var check = TYPE_CHECKS[types[field]];
      if (check && !check(v)) {
        violations.push({ code: "type", field: field, expected: types[field], value: v });
      }
    });
    return violations;
  }

  function checkRequired(pol, row) {
    var violations = [];
    (pol.required || []).forEach(function (field) {
      if (row[field] === undefined || row[field] === null) {
        violations.push({ code: "required", field: field });
      }
    });
    return violations;
  }

  LiveWebDoc.prototype.policies = function () {
    return deepClone(this._policies);
  };

  LiveWebDoc.prototype.policyFor = function (name) {
    return this._policies[name] || null;
  };

  /** Valida una fila contra las políticas declaradas (sin tocar el store). */
  LiveWebDoc.prototype.checkRow = function (name, row) {
    var pol = this._policies[name];
    if (!pol) return { ok: true, violations: [] };
    var violations = checkRequired(pol, row).concat(checkRowTypes(pol, row));
    if (violations.length) return { ok: false, violations: violations };
    return { ok: true, violations: [] };
  };

  /** Valida el conjunto completo de una colección. */
  LiveWebDoc.prototype.validate = function (name) {
    var pol = this._policies[name];
    var rows = this.data[name] || [];
    if (!pol) return { ok: true, violations: [] };
    var violations = [];
    rows.forEach(function (row, i) {
      var r = this.checkRow(name, row);
      r.violations.forEach(function (v) { violations.push({ row: i, violation: v }); });
    }, this);
    (pol.unique || []).forEach(function (field) {
      var seen = {};
      rows.forEach(function (row, i) {
        var k = stableStringify(row[field]);
        if (seen[k] !== undefined) {
          violations.push({ row: i, violation: { code: "unique", field: field, value: row[field] } });
        } else setOwn(seen, k, i);
      });
    });
    if (pol.maxRows !== null && rows.length > pol.maxRows) {
      violations.push({ code: "maxRows", count: rows.length, limit: pol.maxRows });
    }
    return { ok: violations.length === 0, violations: violations };
  };

  LiveWebDoc.prototype._assertWritable = function (name, op) {
    var pol = this._policies[name];
    if (!pol) return;
    if (pol.readOnly) throw new PolicyError("readOnly", name, "la colección es de solo lectura (operación: " + op + ")");
    if (pol.immutable && op !== "insert") {
      throw new PolicyError("immutable", name, "la colección es inmutable (operación: " + op + ")");
    }
  };

  LiveWebDoc.prototype._assertKey = function (name, row) {
    if (!this._isCrdt(name)) return;
    var k = row[this._keyOf(name)];
    if (k === undefined || k === null) {
      throw new PolicyError("required", name, "las colecciones CRDT requieren la clave '" + this._keyOf(name) + "'");
    }
  };

  LiveWebDoc.prototype._assertRow = function (name, row, existing) {
    var pol = this._policies[name];
    if (!pol) return;
    this._assertKey(name, row);
    var rows = existing || (this.data[name] || []);
    var r = this.checkRow(name, row);
    if (!r.ok) throw new PolicyError(r.violations[0].code, name, "campo '" + (r.violations[0].field || "?") + "' no cumple la política");
    (pol.unique || []).forEach(function (field) {
      var clash = rows.some(function (other) {
        return other[field] !== undefined && stableStringify(other[field]) === stableStringify(row[field]);
      });
      if (clash) throw new PolicyError("unique", name, "el valor de '" + field + "' ya existe");
    });
    if (pol.maxRows !== null && rows.length + 1 > pol.maxRows) {
      throw new PolicyError("maxRows", name, "se supera el máximo de " + pol.maxRows + " filas");
    }
  };

  /** ¿Quedan filas de margen en una colección con `maxRows`? */
  LiveWebDoc.prototype._huecoPara = function (name, cuantas) {
    var pol = this._policies[name];
    if (!pol || pol.maxRows === null) return Infinity;
    return pol.maxRows - (this.data[name] || []).length;
  };

  /** Ejecuta una operación de escritura y notifica la violación de política. */
  LiveWebDoc.prototype._guarded = function (name, fn) {
    try {
      return fn();
    } catch (err) {
      if (err instanceof PolicyError || (err && err.name === "PolicyError")) this._policyEvent(err);
      throw err;
    }
  };

  function applyRetention(rows, pol) {
    var r = pol && pol.retention;
    if (!r || !r.field) return rows;
    var cutoff = r.before ? Date.parse(r.before) : (typeof r.maxDays === "number" ? Date.now() - r.maxDays * 86400000 : null);
    if (cutoff === null || isNaN(cutoff)) return rows;
    return rows.filter(function (row) {
      var t = Date.parse(row[r.field]);
      return isNaN(t) ? true : t >= cutoff;
    });
  }

  LiveWebDoc.prototype._policyEvent = function (error) {
    var payload = { type: "policy", code: error.code, collection: error.collection, detail: error.detail, message: error.message };
    var self = this;
    this._listeners.forEach(function (fn) {
      try { fn(payload); } catch (e) { /* noop */ }
    });
  };

  /* ---------------- CRDT: estampas y fusión (Ola 3) ---------------- */

  LiveWebDoc.prototype._keyOf = function (name) {
    return (this.schema.collections[name] && this.schema.collections[name].key) || "id";
  };

  LiveWebDoc.prototype._isCrdt = function (name) {
    var pol = this._policies[name];
    return !!(pol && pol.crdt);
  };

  /** Estampa una escritura: cada campo recibe la estampa del instante. */
  LiveWebDoc.prototype._stampRow = function (name, keyValue, row, del) {
    if (!this._isCrdt(name) || keyValue === undefined || keyValue === null) return;
    var tabla = this.crdt[name] || (this.crdt[name] = { key: this._keyOf(name), rows: {} });
    tabla.key = this._keyOf(name);
    var clave = String(keyValue);
    var entry = getOwn(tabla.rows, clave);
    if (!entry) { entry = { fields: {}, del: null }; setOwn(tabla.rows, clave, entry); }
    var stamp = this.hlc.now();
    if (del) { entry.del = stamp; return; }
    entry.del = null;
    Object.keys(row || {}).forEach(function (f) {
      Object.defineProperty(entry.fields, f, { value: stamp, enumerable: true, configurable: true, writable: true });
    });
  };

  /** Estampa sólo los campos de un parche (update). */
  LiveWebDoc.prototype._stampFields = function (name, keyValue, patch) {
    if (!this._isCrdt(name) || keyValue === undefined || keyValue === null) return;
    var tabla = this.crdt[name] || (this.crdt[name] = { key: this._keyOf(name), rows: {} });
    var clave = String(keyValue);
    var entry = getOwn(tabla.rows, clave);
    if (!entry) { entry = { fields: {}, del: null }; setOwn(tabla.rows, clave, entry); }
    var stamp = this.hlc.now();
    entry.del = null;
    Object.keys(patch || {}).forEach(function (f) {
      Object.defineProperty(entry.fields, f, { value: stamp, enumerable: true, configurable: true, writable: true });
    });
  };

  /** Estampa de borrado (tumba). */
  LiveWebDoc.prototype._stampDelete = function (name, keyValue) {
    if (!this._isCrdt(name) || keyValue === undefined || keyValue === null) return;
    var tabla = this.crdt[name] || (this.crdt[name] = { key: this._keyOf(name), rows: {} });
    var clave = String(keyValue);
    var entry = getOwn(tabla.rows, clave);
    if (!entry) { entry = { fields: {}, del: null }; setOwn(tabla.rows, clave, entry); }
    entry.del = this.hlc.now();
  };

  /** Avance del reloj con todas las estampas ajenas (para que las siguientes ganen). */
  LiveWebDoc.prototype._observeCrdt = function (crdt) {
    var self = this;
    Object.keys(crdt || {}).forEach(function (name) {
      Object.keys((crdt[name].rows) || {}).forEach(function (clave) {
        var e = crdt[name].rows[clave] || {};
        Object.keys(e.fields || {}).forEach(function (f) { self.hlc.observe(e.fields[f]); });
        self.hlc.observe(e.del);
      });
    });
  };

  /**
   * Fusión CRDT: incorpora los datos (y las estampas) de otro estado.
   * Conmutativa, asociativa e idempotente: merge(a,b) == merge(b,a).
   * Sólo fusiona las colecciones con `crdt: true`; las demás se ignoran.
   */
  LiveWebDoc.prototype.mergeState = function (other) {
    other = other || {};
    var self = this;
    var otherData = isPlainObject(other.data) ? other.data : {};
    var otherCrdt = isPlainObject(other.crdt) ? other.crdt : {};

    this._observeCrdt(otherCrdt);

    Object.keys(otherData).forEach(function (name) {
      if (!self._isCrdt(name)) return;
      if (!otherCrdt[name]) return;               // sin estampas no hay nada que fusionar
      var pol = self._policies[name];
      if (pol && pol.readOnly) {
        self._policyEvent(new PolicyError("readOnly", name, "la colección es de sólo lectura: no se fusiona"));
        return;
      }
      var key = otherCrdt[name].key || self._keyOf(name);
      var porClaveA = indexBy(self.data[name] || [], key);
      var porClaveB = indexBy(otherData[name], key);
      var tablaA = self.crdt[name] || (self.crdt[name] = { key: key, rows: {} });
      var tablaB = otherCrdt[name];
      /* AUD-018 (P1-2): las claves no pueden salir sólo de los arrays de datos.
       * Una fila **borrada** está ausente en los dos arrays, pero su tumba vive
       * en `rows`; si no se incluye, la tumba se descarta y una réplica que
       * aún tenga la fila vieja la **resucita** al fusionar. La unión debe
       * cubrir también las claves estampadas. */
      var claves = {};
      Object.keys(porClaveA).forEach(function (k) { setOwn(claves, k, true); });
      Object.keys(porClaveB).forEach(function (k) { setOwn(claves, k, true); });
      Object.keys(tablaA.rows || {}).forEach(function (k) { setOwn(claves, k, true); });
      Object.keys(tablaB.rows || {}).forEach(function (k) { setOwn(claves, k, true); });

      var filas = [];
      var nuevas = {};
      Object.keys(claves).forEach(function (k) {
        var r = mergeCrdtRow(getOwn(porClaveA, k), getOwn(tablaA.rows, k), getOwn(porClaveB, k), getOwn(tablaB.rows, k));
        setOwn(nuevas, k, { fields: r.stamps, del: r.del });
        if (r.alive) filas.push(r.row);
      });
      /* AUD-018 (P2): la fusión no estaba sometida a gobernanza. Una réplica
       * podía recibir por la red un estado que violara `required`, `unique`,
       * `maxRows`, `type` o `immutable` y aplicarlo sin más. Ahora el
       * resultado se valida **antes** de tocar `data`; si bloquea, la
       * colección no se fusiona y se reporta. Es determinista (mismo estado y
       * mismas políticas ⇒ misma decisión en todas las réplicas). */
      var bloqueo = primeraBloqueante(self._policies, setOwn({}, name, filas));
      if (!bloqueo && pol.immutable) {
        var previas = indexBy(self.data[name] || [], key);
        for (var i = 0; i < filas.length; i++) {
          if (!getOwn(previas, String(filas[i][key]))) {
            bloqueo = { code: "immutable", collection: name, row: i };
            break;
          }
        }
      }
      if (bloqueo) {
        var detalle = bloqueo.code === "maxRows"
          ? bloqueo.count + " filas (máximo " + bloqueo.limit + ")"
          : "fila " + bloqueo.row + (bloqueo.field ? " · campo '" + bloqueo.field + "'" : "");
        self._policyEvent(new PolicyError(bloqueo.code, name, "la fusión se rechaza: " + detalle));
        return;
      }
      tablaA.rows = nuevas;
      tablaA.key = key;
      self.data[name] = filas;
      self._invalidate([name]);
    });

    this._reportViolations();
    return this;
  };

  /** Fusión en una copia: no toca esta instancia. */
  LiveWebDoc.prototype.mergedWith = function (other) {
    var copia = new LiveWebDoc(this.snapshot());
    copia.mergeState(other);
    return copia.snapshot();
  };

  /**
   * Cambia la identidad del nodo y su reloj. Necesario antes de escribir en
   * una réplica: las estampas llevan el nodeId, así que reasignar `nodeId`
   * sin regenerar el stamper produciría escrituras con identidad falsa.
   */
  LiveWebDoc.prototype.setNodeId = function (id) {
    if (id === undefined || id === null || id === "") throw new Error("setNodeId requiere un identificador no vacío.");
    this.nodeId = String(id);
    this.hlc = createStamper(this.nodeId);
    // Se conserva la historia: el reloj no debe retroceder al cambiar de nodo.
    this._observeCrdt(this.crdt);
    return this;
  };

  /* ---------------- Store ---------------- */

  LiveWebDoc.prototype.collections = function () {
    return Object.keys(this.schema.collections || {});
  };

  LiveWebDoc.prototype.collection = function (name) {
    return this.data[name] || [];
  };

  LiveWebDoc.prototype.setData = function (name, rows) {
    var self = this;
    return this._guarded(name, function () {
      // Un no-array no debe vaciar la colección en silencio (pérdida de datos):
      // sólo `null`/`undefined` significan "vaciar", y un array es lo esperado.
      if (rows != null && !Array.isArray(rows)) {
        throw new Error("setData: se esperaba un array de filas para '" + name + "'.");
      }
      var list = rows == null ? [] : deepClone(rows);
      self._assertWritable(name, "setData");
      var pol = self._policies[name];
      if (pol) {
        var violations = [];
        list.forEach(function (row, i) {
          self._assertKey(name, row);
          var r = self.checkRow(name, row);
          r.violations.forEach(function (v) { violations.push({ row: i, violation: v }); });
        });
        if (violations.length) {
          throw new PolicyError(violations[0].violation.code, name, "fila " + violations[0].row + " inválida");
        }
        // La unicidad también se exige al reemplazar la colección completa.
        (pol.unique || []).forEach(function (field) {
          var seen = {};
          list.forEach(function (row, i) {
            var k = stableStringify(row[field]);
            if (seen[k] !== undefined) {
              throw new PolicyError("unique", name, "el valor de '" + field + "' está repetido en la fila " + i);
            }
            setOwn(seen, k, i);
          });
        });
        list = applyRetention(list, pol);
        if (pol.maxRows !== null && list.length > pol.maxRows) {
          throw new PolicyError("maxRows", name, "se supera el máximo de " + pol.maxRows + " filas");
        }
      }
      self.data[name] = list;
      if (self._isCrdt(name)) {
        self.crdt[name] = { key: self._keyOf(name), rows: {} };
        list.forEach(function (row) { self._stampRow(name, row[self._keyOf(name)], row); });
      }
      self._invalidate([name]);
      return self;
    });
  };

  /**
   * Inserta una fila, o varias a la vez. Un lote pasa una sola vez por la
   * gobernanza y una sola vez por la invalidación de vistas.
   * @param {string} name
   * @param {object|object[]} row
   */
  LiveWebDoc.prototype.insert = function (name, row) {
    var self = this;
    var filas = Array.isArray(row) ? row : [row];
    if (!filas.length) return this;
    return this._guarded(name, function () {
      if (!self.data[name]) self.data[name] = [];
      self._assertWritable(name, "insert");
      // Primero se valida el lote entero: si una fila no vale, no se escribe nada.
      filas.forEach(function (fila) { self._assertRow(name, fila); });
      // `maxRows` cuenta el lote completo: un lote que desborda se descarta entero.
      var hueco = self._huecoPara(name, filas.length);
      if (filas.length > hueco) {
        throw new PolicyError("maxRows", name, "se supera el máximo de " + self._policies[name].maxRows + " filas");
      }
      filas.forEach(function (fila) {
        self.data[name].push(deepClone(fila));
        self._stampRow(name, fila[self._keyOf(name)], fila);
      });
      self._invalidate([name]);
      return self;
    });
  };

  LiveWebDoc.prototype.update = function (name, key, patch) {
    var self = this;
    return this._guarded(name, function () {
      var rows = self.data[name] || [];
      var kp = (self.schema.collections[name] && self.schema.collections[name].key) || "id";
      self._assertWritable(name, "update");
      var next = null;
      for (var i = 0; i < rows.length; i++) {
        if (rows[i][kp] === key) {
          next = mergeRow(rows[i], patch);
          break;
        }
      }
      if (next) {
        var keep = rows.filter(function (r) { return r[kp] !== key; });
        self._assertRow(name, next, keep);
        for (var j = 0; j < rows.length; j++) {
          if (rows[j][kp] === key) { rows[j] = next; break; }
        }
        self._stampFields(name, next[kp], patch);
      }
      self._invalidate([name]);
      return self;
    });
  };

  LiveWebDoc.prototype.remove = function (name, key) {
    var self = this;
    return this._guarded(name, function () {
      var rows = self.data[name] || [];
      var kp = (self.schema.collections[name] && self.schema.collections[name].key) || "id";
      self._assertWritable(name, "remove");
      self.data[name] = rows.filter(function (r) { return r[kp] !== key; });
      self._stampDelete(name, key);
      self._invalidate([name]);
      return self;
    });
  };

  /* ---------------- Reactividad ---------------- */

  LiveWebDoc.prototype._invalidate = function (collections) {
    this._revision++;
    var self = this;
    // Suscripciones por colección (Ola 3): con colecciones vacías, todas.
    var afectadas = (collections && collections.length)
      ? collections
      : Object.keys(this.data);
    if (this._batch > 0) {
      var acumuladas = this._batchCols || (this._batchCols = new Set());
      afectadas.forEach(function (c) { acumuladas.add(c); });
    } else if (this._colListeners.size) {
      var payload = { collections: afectadas, revision: this._revision };
      this._colListeners.forEach(function (fn) {
        try { fn(payload); } catch (e) { /* noop */ }
      });
    }
    this.views.forEach(function (def, name) {
      var deps = [];
      if (def.from) deps.push(def.from);
      if (def.fromView) deps.push(def.fromView);
      if (Array.isArray(def.sources)) deps = deps.concat(def.sources);
      // Si la vista depende de otra vista sucia, también se marca.
      var touched = deps.some(function (d) { return collections.indexOf(d) !== -1; });
      if (!touched && def.fromView && self._dirty.has(def.fromView)) touched = true;
      if (touched) self._dirty.add(name);
    });
    if (this._batch === 0) this._emit();
  };

  LiveWebDoc.prototype._compute = function (name) {
    var def = this.views.get(name);
    if (!def) throw new Error("Vista no registrada: " + name);
    // Detección de ciclos: una vista que depende (directa o transitivamente) de
    // sí misma no tiene valor. Sin esto, la recursión agota la pila con un
    // "Maximum call stack size exceeded" críptico.
    if (this._computing.has(name)) {
      throw new Error("Vista circular: '" + name + "' depende de sí misma.");
    }
    this._computing.add(name);
    var result;
    try {
      result = this._evaluate(def);
    } finally {
      this._computing.delete(name);
    }
    var prev = this._cache.get(name);
    var changed = prev === undefined || !equal(prev, result);
    if (changed) {
      this._cache.set(name, result);
      var self = this;
      // Propagación a vistas que dependen de esta (push de "sucio" ya se hizo en invalidate;
      // aquí el early cutoff evita propagar si el resultado no cambió).
      this.views.forEach(function (other, otherName) {
        if (otherName === name) return;
        if (other.fromView === name && changed) self._dirty.add(otherName);
      });
    }
    this._dirty.delete(name);
    return result;
  };

  LiveWebDoc.prototype.view = function (name) {
    if (this._dirty.has(name)) this._compute(name);
    var r = this._cache.get(name);
    if (!r) throw new Error("Vista no registrada: " + name);
    return { columns: r.columns, rows: deepClone(r.rows) };
  };

  LiveWebDoc.prototype._evaluate = function (def) {
    var rows;
    if (def.fromView) {
      var base = this.view(def.fromView);
      rows = deepClone(base.rows);
    } else {
      rows = deepClone(this.data[def.from] || []);
    }

    if (def.where) rows = rows.filter(function (r) { return matchWhere(r, def.where); });

    var items = selectItems(def.select);
    var hasAgg = items.some(function (it) { return it.kind === "aggregate"; });
    var hasGroupBy = Array.isArray(def.groupBy) && def.groupBy.length > 0;

    if (hasAgg || hasGroupBy) {
      rows = aggregateRows(rows, def.groupBy, items);
    } else if (def.select) {
      rows = rows.map(function (r) { return projectRow(r, items); });
    }

    if (def.distinct) rows = dedupeRows(rows);
    if (def.orderBy) rows = orderByRows(rows, def.orderBy);
    // `offset: 0` / `limit: 0` son valores válidos: solo `null`/`undefined`
    // significan "sin límite". Se sanea a entero no negativo.
    if (def.offset != null) rows = rows.slice(Math.max(0, def.offset | 0));
    if (def.limit != null) rows = rows.slice(0, Math.max(0, def.limit | 0));

    return {
      columns: def.select ? items.map(function (it) { return it.alias; }) : null,
      rows: rows
    };
  };

  /* ---------------- Consultas ---------------- */

  /** Consulta. Acepta dos formas:
   *   query("ventas", { where, orderBy, limit, select })  → array de filas
   *   query({ from, select, where, groupBy, orderBy, limit }) → { columns, rows }
   * La segunda es la misma definición que usan las vistas declarativas.
   */
  LiveWebDoc.prototype.query = function (name, opts) {
    if (name && typeof name === "object") return this._evaluate(name);
    opts = opts || {};
    var rows = deepClone(this.data[name] || []);
    if (opts.where) rows = rows.filter(function (r) { return matchWhere(r, opts.where); });
    if (opts.orderBy) rows = orderByRows(rows, opts.orderBy);
    if (opts.offset != null) rows = rows.slice(Math.max(0, opts.offset | 0));
    if (opts.limit != null) rows = rows.slice(0, Math.max(0, opts.limit | 0));
    if (opts.select) rows = rows.map(function (r) { return projectRow(r, selectItems(opts.select)); });
    if (opts.distinct) rows = dedupeRows(rows);
    return rows;
  };

  /* ---------------- Linaje ---------------- */

  LiveWebDoc.prototype.provenanceFor = function (collection) {
    return this.provenance[collection] || null;
  };

  LiveWebDoc.prototype.viewProvenance = function (name) {
    var def = this.views.get(name);
    if (!def) throw new Error("Vista no registrada: " + name);
    var chain = [];
    var current = def;
    var visitadas = new Set();
    var guard = 0;
    while (current && guard++ < 50) {
      if (visitadas.has(current.name)) {
        throw new Error("Vista circular en el linaje: '" + current.name + "' aparece dos veces.");
      }
      visitadas.add(current.name);
      chain.push({
        view: current.name,
        from: current.from || current.fromView || null,
        source: current.from ? (this.provenance[current.from] || null) : null
      });
      if (!current.fromView) break;
      current = this.views.get(current.fromView);
    }
    return {
      view: name,
      chain: chain,
      computedAt: new Date().toISOString(),
      revision: this._revision
    };
  };

  /* ---------------- Contrato de agente ---------------- */

  LiveWebDoc.prototype.agentContract = function () {
    var self = this;
    var meta = this.meta || {};
    var agent = isPlainObject(meta.agent) ? meta.agent : {};
    var policies = isPlainObject(meta.policies) ? meta.policies : {};
    var interaction = isPlainObject(meta.interaction) ? meta.interaction : null;

    var collections = this.collections().map(function (name) {
      var c = self.schema.collections[name] || {};
      return {
        name: name,
        key: c.key || "id",
        fields: c.fields || {},
        count: (self.data[name] || []).length,
        provenance: self.provenance[name] || null
      };
    });

    var views = Array.from(this.views.values()).map(function (v) {
      return {
        name: v.name,
        description: v.description || "",
        from: v.from || v.fromView || null,
        parameters: v.parameters || [],
        returns: v.returns || null
      };
    });

    return {
      format: FORMAT,
      version: this.version,
      dataFormat: meta.dataFormat || "json",
      encoding: meta.dataEncoding || null,
      name: agent.name || meta.name || "untitled",
      description: agent.description || meta.description || "",
      author: agent.author || null,
      license: agent.license || null,
      generatedAt: new Date().toISOString(),
      collections: collections,
      views: views,
      provenance: this.provenance,
      policies: policies,
      interaction: interaction || {
        queryable: true,
        cite: "Cita el documento completo y su procedencia.",
        avoid: ["No infieras datos que no estén explícitos en las vistas."]
      }
    };
  };

  /* ---------------- Serialización ---------------- */

  LiveWebDoc.prototype.export = function () {
    var self = this;
    var data = {};
    var excluded = [];
    Object.keys(this.data).forEach(function (name) {
      var pol = self._policies[name];
      if (pol && pol.noExport) { excluded.push(name); return; }
      data[name] = self.data[name];
    });
    var crdt = {};
    Object.keys(this.crdt).forEach(function (name) {
      var pol = self._policies[name];
      if (pol && pol.noExport) return;
      crdt[name] = self.crdt[name];
    });
    var out = {
      format: this.format,
      version: this.version,
      meta: this.meta,
      schema: this.schema,
      data: data,
      crdt: crdt,
      nodeId: this.nodeId,
      // Las políticas forman parte del contrato: sin ellas el documento
      // re-cargado perdería la gobernanza y el modo CRDT.
      policies: this._policies,
      provenance: this.provenance,
      views: Array.from(this.views.values())
    };
    if (excluded.length) out.excludedFromExport = excluded;
    return deepClone(out);
  };

  LiveWebDoc.prototype.serialize = function () {
    return JSON.stringify(this.export());
  };

  LiveWebDoc.fromJSON = function (text) {
    var obj = typeof text === "string" ? JSON.parse(text) : text;
    return new LiveWebDoc(obj);
  };

  /* ---------------- Eventos y lotes ---------------- */

  LiveWebDoc.prototype.onChange = function (fn) {
    this._listeners.add(fn);
    var self = this;
    return function () { self._listeners.delete(fn); };
  };

  /** Suscripción por colección (Ola 3): recibe { collections, revision }. */
  LiveWebDoc.prototype.onCollectionChange = function (fn) {
    this._colListeners.add(fn);
    var self = this;
    return function () { self._colListeners.delete(fn); };
  };

  LiveWebDoc.prototype._emit = function () {
    var self = this;
    this._listeners.forEach(function (fn) {
      try { fn({ revision: self._revision, dirty: Array.from(self._dirty) }); } catch (e) { /* noop */ }
    });
  };

  /** Notifica el commit de un lote a los suscriptores de colección. */
  LiveWebDoc.prototype._emitCollections = function (afectadas) {
    if (!this._colListeners.size) return;
    var cols = afectadas || Object.keys(this.data);
    var payload = { collections: cols, revision: this._revision };
    this._colListeners.forEach(function (fn) {
      try { fn(payload); } catch (e) { /* noop */ }
    });
  };

  /** Volcado completo del estado (sin aplicar `noExport`: la persistencia no es exportar). */
  LiveWebDoc.prototype.snapshot = function () {
    var out = this.export();
    delete out.excludedFromExport;
    Object.keys(this._policies).forEach(function (name) {
      var pol = this._policies[name];
      if (pol && pol.noExport && this.data[name]) {
        out.data[name] = this.data[name];
        if (this.crdt[name]) out.crdt[name] = this.crdt[name];
      }
    }, this);
    out.nodeId = this.nodeId;
    return out;
  };

  /**
   * Lote transaccional: si el callback lanza, se restaura el estado previo
   * (rollback) y solo entonces se propaga el error.
   */
  LiveWebDoc.prototype.batch = function (fn) {
    var self = this;
    var snapshot = {
      data: deepClone(this.data),
      meta: deepClone(this.meta),
      crdt: deepClone(this.crdt),
      revision: this._revision
    };
    this._batch++;
    var done = false;

    function finish(cols) {
      if (done) return;
      done = true;
      self._batch--;
      if (self._batch === 0) {
        self._emit();
        self._emitCollections(cols || Array.from(self._batchCols || []));
        self._batchCols = new Set();
      }
    }

    function rollback(err) {
      var cols = Array.from(self._batchCols || []);
      self._batchCols = new Set();
      self.data = snapshot.data;
      self.meta = snapshot.meta;
      self.crdt = snapshot.crdt;
      self._revision = snapshot.revision;
      self._cache.clear();
      self.views.forEach(function (def, name) { self._dirty.add(name); });
      finish(cols);
      throw err;
    }

    var result;
    try {
      result = fn(this);
    } catch (e) {
      rollback(e);
    }
    if (result && typeof result.then === "function") {
      return result.then(finish, function (e) { rollback(e); });
    }
    finish();
    return result;
  };

  /* ---------------- Persistencia (Ola 2b) ---------------- */

  function requireModule(name) {
    if (typeof require === "function") {
      try { return require("./" + name); } catch (e) { return null; }
    }
    return null;
  }

  function codecRef() {
    if (typeof LWDCodec !== "undefined") return LWDCodec;
    return requireModule("codec");
  }

  function persistRef() {
    if (typeof LWDPersist !== "undefined") return LWDPersist;
    return requireModule("persist");
  }

  function stateId(opts, doc) {
    opts = opts || {};
    return opts.id || (doc.meta && (doc.meta.name || doc.meta.title)) || "livewebdoc";
  }

  LiveWebDoc.prototype.rowCount = function () {
    var n = 0;
    Object.keys(this.data || {}).forEach(function (k) { n += (this.data[k] || []).length; }, this);
    return n;
  };

  /** Serializa el documento (columnar+gzip, base64) y lo guarda en disco. */
  LiveWebDoc.prototype.saveState = function (opts) {
    var C = codecRef();
    if (!C) return Promise.reject(new Error("LiveWebDoc: el códec (src/codec.js) no está cargado."));
    var P = persistRef();
    if (!P) return Promise.reject(new Error("LiveWebDoc: el módulo de persistencia (src/persist.js) no está cargado."));
    var id = stateId(opts, this);
    var self = this;
    return C.packState(this.snapshot(), { gzip: true }).then(function (b64) {
      return P.save(id, b64).then(function () {
        return { id: id, rows: self.rowCount(), persistent: P.isPersistent ? P.isPersistent() : false };
      });
    });
  };

  /** Restaura el estado guardado, si existe. Devuelve el estado o null. */
  LiveWebDoc.prototype.loadState = function (opts) {
    var C = codecRef();
    if (!C) return Promise.reject(new Error("LiveWebDoc: el códec (src/codec.js) no está cargado."));
    var P = persistRef();
    if (!P) return Promise.reject(new Error("LiveWebDoc: el módulo de persistencia (src/persist.js) no está cargado."));
    var id = stateId(opts, this);
    var self = this;
    return P.load(id).then(function (b64) {
      if (!b64) return null;
      return C.unpackState(b64, { gzip: true }).then(function (obj) {
        self.applyState(obj);
        return obj;
      });
    });
  };

  LiveWebDoc.prototype.hasState = function (opts) {
    var P = persistRef();
    if (!P) return Promise.reject(new Error("LiveWebDoc: el módulo de persistencia no está cargado."));
    return P.load(stateId(opts, this)).then(function (v) { return v != null; });
  };

  LiveWebDoc.prototype.clearState = function (opts) {
    var P = persistRef();
    if (!P) return Promise.reject(new Error("LiveWebDoc: el módulo de persistencia no está cargado."));
    return P.remove(stateId(opts, this));
  };

  /* Gobernanza bloqueante al restaurar: si el estado incoming viola una de
     estas reglas, la restauración se rechaza y el estado activo no se toca.
     `retention` no bloquea (se aplica podando) y `readOnly`/`immutable` no
     aplican a una restauración. */
  var POLITICAS_BLOQUEANTES = { required: true, unique: true, maxRows: true, type: true };

  /** Primera violación bloqueante de un candidato (estado, no instancia). */
  function primeraBloqueante(policies, data) {
    var nombres = Object.keys(policies);
    for (var i = 0; i < nombres.length; i++) {
      var name = nombres[i], pol = policies[name], rows = data[name] || [];
      for (var j = 0; j < rows.length; j++) {
        var vs = checkRequired(pol, rows[j]).concat(checkRowTypes(pol, rows[j]));
        for (var k = 0; k < vs.length; k++) {
          if (POLITICAS_BLOQUEANTES[vs[k].code]) {
            return { code: vs[k].code, collection: name, row: j, field: vs[k].field };
          }
        }
      }
      for (var u = 0; u < (pol.unique || []).length; u++) {
        var field = pol.unique[u], seen = {};
        for (var r = 0; r < rows.length; r++) {
          var clave = stableStringify(rows[r][field]);
          if (seen[clave] !== undefined) {
            return { code: "unique", collection: name, row: r, field: field };
          }
          setOwn(seen, clave, r);
        }
      }
      if (pol.maxRows !== null && rows.length > pol.maxRows) {
        return { code: "maxRows", collection: name, count: rows.length, limit: pol.maxRows };
      }
    }
    return null;
  }

  /**
   * Aplica un estado serializado a esta instancia.
   * Por defecto es **atómica**: valida el candidato (retención incluida) y, si
   * viola una política bloqueante, lanza sin modificar el estado activo.
   * Con `{ atomico: false }` conserva el comportamiento antiguo: aplica el
   * estado y notifica las violaciones por evento.
   */
  LiveWebDoc.prototype.applyState = function (obj, opts) {
    opts = opts || {};
    var atomico = opts.atomico !== false;
    obj = obj || {};

    // 1. Construye el candidato sin tocar el estado activo.
    var meta = this.meta, policies = this._policies, schema = this.schema,
        data = this.data, provenance = this.provenance, crdt = this.crdt;
    if (isPlainObject(obj.meta)) {
      meta = deepClone(obj.meta);
      // Las políticas viajan con el estado: se reaplican, no se heredan en silencio.
      // `export()`/`snapshot()` las ponen en la raíz; `meta.policies` es el origen clásico.
      policies = normalizePolicies(obj.policies || meta.policies || {});
    }
    if (isPlainObject(obj.schema)) schema = deepClone(obj.schema);
    if (isPlainObject(obj.data)) data = deepClone(obj.data);
    if (isPlainObject(obj.provenance)) provenance = deepClone(obj.provenance);
    if (isPlainObject(obj.crdt)) crdt = deepClone(obj.crdt);

    // 2. La retención se aplica sobre la copia del candidato.
    Object.keys(policies).forEach(function (name) {
      if (data[name]) data[name] = applyRetention(data[name], policies[name]);
    });

    // 3. Gobernanza bloqueante: si falla, el estado activo queda intacto.
    if (atomico) {
      var bloqueo = primeraBloqueante(policies, data);
      if (bloqueo) {
        var detalle = bloqueo.code === "maxRows"
          ? bloqueo.count + " filas (máximo " + bloqueo.limit + ")"
          : "fila " + bloqueo.row + (bloqueo.field ? " · campo '" + bloqueo.field + "'" : "");
        throw new PolicyError(bloqueo.code, bloqueo.collection, detalle);
      }
    }

    // 4. Aplica.
    this.meta = meta;
    this._policies = policies;
    this.schema = schema;
    this.data = data;
    this.provenance = provenance;
    // CRDT: el estado restaurado trae sus estampas; si no, se generan.
    if (isPlainObject(obj.crdt)) {
      this.crdt = crdt;
      this._observeCrdt(this.crdt);
    } else {
      this.crdt = {};
      var self0 = this;
      Object.keys(this.data).forEach(function (n) {
        if (!self0._isCrdt(n)) return;
        self0.crdt[n] = { key: self0._keyOf(n), rows: {} };
        self0.data[n].forEach(function (r) { self0._stampRow(n, r[self0._keyOf(n)], r); });
      });
    }
    this.views = new Map();
    var self = this;
    (obj.views || []).forEach(function (v) { self.registerView(v); });
    // Al restaurar un estado, todas las vistas deben reevaluarse.
    this._cache.clear();
    this._dirty.clear();
    this.views.forEach(function (def, name) { self._dirty.add(name); });
    this._revision = 0;
    this._invalidate([]);
    if (!atomico) this._reportViolations();
    return this;
  };

  /** Recorre las colecciones con políticas y emite un evento por cada violación. */
  LiveWebDoc.prototype._reportViolations = function () {
    var self = this;
    Object.keys(this._policies).forEach(function (name) {
      if (!self.data[name]) return;
      self.validate(name).violations.forEach(function (v) {
        var code = v.code || (v.violation && v.violation.code) || "policy";
        var detail = v.violation
          ? "fila " + v.row + (v.violation.field ? " · campo '" + v.violation.field + "'" : "")
          : (v.count !== undefined ? v.count + " filas (máximo " + v.limit + ")" : "estado restaurado no válido");
        self._policyEvent(new PolicyError(code, name, detail));
      });
    });
  };

  /* ---------------- Intercambio: CSV ---------------- */

  function csvCell(v) {
    if (v === null || v === undefined) return "";
    var s = typeof v === "string" ? v : JSON.stringify(v);
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  /** CSV de una colección, con la cabecera derivada del esquema. */
  LiveWebDoc.prototype.toCSV = function (name) {
    var rows = this.data[name] || [];
    var fields = this.schema.collections[name] && this.schema.collections[name].fields
      ? Object.keys(this.schema.collections[name].fields)
      : (rows[0] ? Object.keys(rows[0]) : []);
    var lines = [fields.join(",")];
    rows.forEach(function (row) {
      lines.push(fields.map(function (f) { return csvCell(row[f]); }).join(","));
    });
    return lines.join("\n");
  };

  function parseCSVLine(line) {
    var out = [];
    var cur = "";
    var inQ = false;
    for (var i = 0; i < line.length; i++) {
      var c = line[i];
      if (inQ) {
        if (c === '"') {
          if (line[i + 1] === '"') { cur += '"'; i++; }
          else inQ = false;
        } else cur += c;
      } else if (c === '"') inQ = true;
      else if (c === ",") { out.push(cur); cur = ""; }
      else cur += c;
    }
    out.push(cur);
    return out;
  }

  /* CSV completo: respeta los saltos de línea dentro de campos entrecomillados,
   * que escribiría `toCSV` si un valor los contuviera. */
  function parseCSVRows(text) {
    var filas = [];
    var campos = [];
    var cur = "";
    var inQ = false;
    var i = 0;
    while (i < text.length) {
      var c = text[i];
      if (inQ) {
        if (c === '"') {
          if (text[i + 1] === '"') { cur += '"'; i += 2; continue; }
          inQ = false; i++; continue;
        }
        cur += c; i++; continue;
      }
      if (c === '"') { inQ = true; i++; continue; }
      if (c === ",") { campos.push(cur); cur = ""; i++; continue; }
      if (c === "\n") { campos.push(cur); filas.push(campos); campos = []; cur = ""; i++; continue; }
      if (c === "\r") { i++; continue; }
      cur += c; i++;
    }
    if (cur !== "" || campos.length) { campos.push(cur); filas.push(campos); }
    return filas;
  }

  function coerce(value, declared, line) {
    if (value === "" || value == null) return null;
    switch (declared) {
      case "number": case "float": {
        var n = Number(value);
        if (!isFinite(n)) throw new Error("fromCSV: línea " + line + " · '" + value + "' no es un número");
        return n;
      }
      case "integer": case "int": {
        var i = parseInt(value, 10);
        if (!isFinite(i)) throw new Error("fromCSV: línea " + line + " · '" + value + "' no es un entero");
        return i;
      }
      case "boolean": case "bool": return value === "true" || value === "1";
      default: return value;
    }
  }

  /** Importa CSV a una colección aplicando los tipos del esquema. */
  LiveWebDoc.prototype.fromCSV = function (name, text) {
    var filas = parseCSVRows(text == null ? "" : String(text))
      .filter(function (f) { return !(f.length === 1 && f[0] === ""); });
    if (!filas.length) { this.setData(name, []); return this; }
    var fields = filas[0];
    var declared = (this.schema.collections[name] && this.schema.collections[name].fields) || {};
    var rows = filas.slice(1).map(function (cells, idx) {
      var row = {};
      fields.forEach(function (f, i) { row[f] = coerce(cells[i], declared[f], idx + 2); });
      return row;
    });
    return this.setData(name, rows);
  };

  /* ---------------- Huella del contrato (integridad) ---------------- */

  function fnv1a64(str) {
    var h1 = 0x811c9dc5, h2 = 0x01000193;
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      h1 = (h1 ^ c) >>> 0;
      h1 = (h1 * 0x01000193) >>> 0;
      h2 = (h2 + (c ^ (i & 255))) >>> 0;
      h2 = (h2 * 0x85ebca6b) >>> 0;
      h2 = ((h2 << 13) | (h2 >>> 19)) >>> 0;
    }
    return (("0000000" + h1.toString(16)).slice(-8) + ("0000000" + h2.toString(16)).slice(-8));
  }

  /**
   * Huella del contrato de agente. Excluye `generatedAt` (efímero) para que
   * dos copias del mismo documento produzcan la misma huella.
   */
  LiveWebDoc.prototype.contractHash = function () {
    var c = this.agentContract();
    delete c.generatedAt;
    var text = stableStringify(c);
    return { algorithm: "fnv1a64", hex: fnv1a64(text) };
  };

  /** Huella SHA-256 cuando hay crypto.subtle; si no, FNV-1a. */
  LiveWebDoc.prototype.contractFingerprint = function () {
    var c = this.agentContract();
    delete c.generatedAt;
    var text = stableStringify(c);
    var sync = this.contractHash();
    if (typeof crypto !== "undefined" && crypto && crypto.subtle && typeof crypto.subtle.digest === "function") {
      var data = typeof TextEncoder !== "undefined" ? new TextEncoder().encode(text) : null;
      if (data) {
        return crypto.subtle.digest("SHA-256", data).then(function (buf) {
          var bytes = new Uint8Array(buf);
          var hex = "";
          for (var i = 0; i < bytes.length; i++) hex += ("0" + bytes[i].toString(16)).slice(-2);
          return { algorithm: "sha-256", hex: hex };
        });
      }
    }
    return Promise.resolve(sync);
  };

  /** CSV de todas las colecciones. */
  LiveWebDoc.prototype.exportCSV = function () {
    var self = this;
    var out = {};
    this.collections().forEach(function (name) { out[name] = self.toCSV(name); });
    return out;
  };

  LiveWebDoc.FORMAT = FORMAT;
  LiveWebDoc.VERSION = VERSION;
  LiveWebDoc.PolicyError = PolicyError;

  return { LiveWebDoc: LiveWebDoc, FORMAT: FORMAT, VERSION: VERSION, PolicyError: PolicyError };
});
