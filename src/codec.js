/*!
 * LiveWebDoc — códec columnar comprimido (v2).
 *
 * Serializa los datos de un documento a una forma **columnar** binaria (una
 * columna por campo) y, de forma opcional, la comprime con gzip. El resultado
 * se incrusta en el HTML como base64 dentro de
 * <lwd-data format="columnar" encoding="gzip">.
 *
 * Es un script autónomo (UMD): funciona en el navegador (window.LWDCodec)
 * y en Node (module.exports), sin dependencias.
 *
 * v2 elige **automáticamente la codificación más compacta por columna**
 * (igual que Parquet/Arrow eligen codificación por columna):
 *   - textos   → dictionary encoding (diccionario + índices varint)
 *   - enteros  → delta + zigzag varint
 *   - booleanos→ run-length encoding (RLE)
 *   - floats y JSON → plain (ancho fijo / longitud + UTF-8)
 * Cada columna declara su codificación en la cabecera, así que una columna con
 * alta entropía se queda en "plain" sin penalización y una repetida se encoge.
 *
 * Formato binario (little-endian):
 *   cabecera:  "LWD2C" (5 bytes) + versión (u8) + núm. colecciones (u32)
 *   por colección:
 *     nombre (u16 longitud + UTF-8)
 *     núm. filas (u32)
 *     núm. columnas (u16)
 *     por columna:
 *       nombre (u16 longitud + UTF-8)
 *       tipo (u8: 0=null, 1=bool, 2=int32, 3=float64, 4=string, 5=json)
 *       codificación (u8: 0=plain, 1=dict, 2=delta, 3=rle)
 *       mapa de nulos (ceil(filas/8) bytes)   [si tipo != 0]
 *       valores (sólo no nulos, en orden de fila):
 *         plain bool    → 1 byte por valor
 *         plain int32   → 4 bytes LE
 *         plain float64 → 8 bytes LE
 *         plain string  → u32 longitud + UTF-8
 *         plain json    → u32 longitud + JSON en UTF-8
 *         dict string   → u32 núm. entradas; entradas: u16 longitud + UTF-8;
 *                          luego un varint con el índice por valor
 *         delta int32   → varint(zigzag(primero)); luego varint(zigzag(delta))
 *         rle bool      → u32 núm. tramos; por tramo: u8 valor + varint longitud
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.LWDCodec = factory();
  }
})(typeof self !== "undefined" ? self : globalThis, function () {
  "use strict";

  /* Prefijo único: evita repetir la cadena en cada error (presupuesto de tamaño). */
  function err(m) { throw new Error("LWDCodec: " + m); }

  /* AUD-012 (H6): un campo o colección llamado `__proto__` no es un nombre
   * como cualquiera en JavaScript. Con `obj["__proto__"] = v` no se crea una
   * propiedad: se invoca el *setter* heredado y el valor se pierde (o, peor,
   * se cuelan en `Object.prototype`). `constructor` y `prototype` sí crean
   * propiedad propia, pero se tratan igual para que JS y Python —donde son
   * claves de diccionario sin significado especial— decodifiquen lo mismo.
   * `Object.defineProperty` crea la propiedad de datos sin pasar por el setter. */
  function ponerPropiedad(obj, clave, valor) {
    if (clave === "__proto__" || clave === "constructor" || clave === "prototype") {
      Object.defineProperty(obj, clave, {
        value: valor, enumerable: true, writable: true, configurable: true
      });
      return;
    }
    obj[clave] = valor;
  }

  var MAGIC = "LWD2C";
  var VERSION = 2;

  var T_NULL = 0;
  var T_BOOL = 1;
  var T_INT32 = 2;
  var T_FLOAT64 = 3;
  var T_STRING = 4;
  var T_JSON = 5; // arrays/objetos (y mezclas) serializados como JSON

  var E_PLAIN = 0;
  var E_DICT = 1;
  var E_DELTA = 2;
  var E_RLE = 3;

  /* Límites de decodificación. El archivo declara cuántas filas, colecciones,
     campos y entradas de diccionario tiene; sin cotas, un buffer pequeño puede
     ordenar reservar una matriz enorme o buclear indefinidamente. Son límites
     generosos para documentos reales (el caso CSN tiene 118.004 filas) y se
     pueden ajustar con `decodeColumnar(buffer, limites)`. */
  var LIMITES = {
    colecciones: 4096,
    filas: 2000000,
    campos: 4096,
    nombre: 4096,        // bytes
    diccionario: 1000000, // entradas
    valor: 16 * 1024 * 1024, // bytes por valor individual
    /* Presupuesto agregado: celdas (filas × campos) por colección. Sin él, los
     * límites por campo no impiden la expansión (p. ej. 4096 campos × 2 M de
     * filas). Se valida ANTES de reservar cada columna. */
    celdas: 5000000,
    /* AUD-012 (H2): las cotas individuales no bastan. Un documento puede traer
     * 4096 colecciones y que cada una se corresponda con su propio presupuesto,
     * de modo que la suma ordena reservar mucho más de lo razonable. Estos
     * límites son **por documento**, se acumulan al leer cada cabecera y se
     * comprueban antes de reservar columnas; Python aplica los mismos.
     *
     * Con `filasTotal` y `celdasTotal` la salida queda acotada: 4 M de filas
     * (objetos de fila) + 12 M de celdas (referencias) no pasan de unos 350 MB
     * en el peor caso. No se añade una tercera cota de memoria porque, con una
     * estimación lineal, o bien es redundante con estas dos o bien las
     * sustituye: no puede ser independiente de ellas. */
    filasTotal: 4000000,          // filas decodificadas en todo el documento
    celdasTotal: 12000000         // filas × campos acumulados
  };
  /* AUD-018 (P2): los límites se podían rebajar a 0, negativo, fraccionario,
   * `NaN` o `Infinity` sin aviso. Un `0` desactiva la cota (todo pasa) y un
   * negativo hace que la primera colección ya falle; `NaN` rompe las
   * comparaciones en silencio. Sólo se admiten enteros positivos y finitos. */
  function mezclarLimites(extra) {
    var l = {};
    for (var k in LIMITES) l[k] = LIMITES[k];
    if (extra) {
      for (var k2 in extra) {
        var v = extra[k2];
        if (typeof v !== "number" || !isFinite(v) || Math.floor(v) !== v || v <= 0) {
          throw new Error("LWDCodec: límite '" + k2 + "' inválido (entero positivo requerido).");
        }
        l[k2] = v;
      }
    }
    return l;
  }

  /** A partir de esta cantidad de valores merece la pena comparar codificaciones. */
  var ADAPTIVE_MIN = 16;

  var TEXT_ENCODER = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
  var TEXT_DECODER = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8") : null;

  /* Un surrogate sin pareja no es un valor Unicode y UTF-8 no puede
   * representarlo. Se **rechaza** al escribir en lugar de sustituirlo en
   * silencio (`TextEncoder` lo cambiaba por U+FFFD, perdiendo el dato) o de
   * volcarlo como WTF-8 (que la implementación Python no puede leer): la misma
   * entrada debe dar el mismo byte en todos los runtimes. */
  /* Alta sin baja detrás, o baja sin alta delante (el `^` cubre la baja que
   * abre la cadena). Un par alto+bajo sí es Unicode válido y no debe rechazarse. */
  var SURROGATE_SOLITARIO = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/;

  function utf8Encode(str) {
    if (SURROGATE_SOLITARIO.test(str)) {
      throw new Error("LWDCodec: la cadena contiene un surrogate sin pareja; no es Unicode válido.");
    }
    if (TEXT_ENCODER) return TEXT_ENCODER.encode(str);
    // Plan B: UTF-8 manual
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 63));
      else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length) {
        var c2 = str.charCodeAt(++i);
        var cp = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00);
        out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
      } else out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return new Uint8Array(out);
  }

  function utf8Decode(bytes, offset, length) {
    if (TEXT_DECODER) return TEXT_DECODER.decode(bytes.subarray(offset, offset + length));
    var s = "";
    for (var i = 0; i < length; i++) s += String.fromCharCode(bytes[offset + i]);
    return decodeURIComponent(escape(s));
  }

  /* ---------------- Escritura ---------------- */

  function Writer() {
    this.cap = 1024;
    this.buf = new Uint8Array(this.cap);
    this.len = 0;
    this.view = new DataView(this.buf.buffer);
  }

  Writer.prototype._grow = function (extra) {
    if (this.len + extra <= this.cap) return;
    var cap = this.cap;
    while (cap < this.len + extra) cap *= 2;
    var next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.len), 0);
    this.buf = next;
    this.cap = cap;
    this.view = new DataView(next.buffer);
  };

  Writer.prototype.u8 = function (v) { this._grow(1); this.buf[this.len++] = v & 0xFF; };
  Writer.prototype.u16 = function (v) { this._grow(2); this.view.setUint16(this.len, v & 0xFFFF, true); this.len += 2; };
  Writer.prototype.u32 = function (v) { this._grow(4); this.view.setUint32(this.len, v >>> 0, true); this.len += 4; };
  Writer.prototype.i32 = function (v) { this._grow(4); this.view.setInt32(this.len, v | 0, true); this.len += 4; };
  Writer.prototype.f64 = function (v) { this._grow(8); this.view.setFloat64(this.len, v, true); this.len += 8; };
  Writer.prototype.bytes = function (b) { this._grow(b.length); this.buf.set(b, this.len); this.len += b.length; };
  Writer.prototype.ascii = function (s) { this.bytes(utf8Encode(s)); };

  /** Varint sin signo (LEB128). */
  Writer.prototype.varint = function (v) {
    var n = v >>> 0;
    if (n < 0) n += 4294967296; // tolera valores negativos Outside u32
    do {
      var b = n & 0x7F;
      n >>>= 7;
      if (n !== 0) b |= 0x80;
      this.u8(b);
    } while (n !== 0);
  };

  /** Varint con zigzag (enteros con signo). */
  Writer.prototype.svarint = function (v) {
    var n = ((v | 0) << 1) ^ ((v | 0) >> 31);
    this.varint(n >>> 0);
  };

  Writer.prototype.take = function () { return this.buf.subarray(0, this.len); };

  /* ---------------- Lectura ---------------- */

  function Reader(buf, limites) {
    this.buf = buf;
    this.pos = 0;
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    this.limites = limites;
  }

  /* Comprobación central de límites: toda lectura pasa por aquí, de modo que un
     buffer corto falla con un error controlado en lugar de un RangeError de
     DataView o un `undefined` colado. */
  Reader.prototype.ensure = function (n) {
    if (!(n >= 0) || this.pos + n > this.buf.length) err("buffer truncado");
  };
  Reader.prototype.restante = function () { return this.buf.length - this.pos; };

  Reader.prototype.u8 = function () { this.ensure(1); return this.buf[this.pos++]; };
  Reader.prototype.u16 = function () { this.ensure(2); var v = this.view.getUint16(this.pos, true); this.pos += 2; return v; };
  Reader.prototype.u32 = function () { this.ensure(4); var v = this.view.getUint32(this.pos, true); this.pos += 4; return v; };
  Reader.prototype.i32 = function () { this.ensure(4); var v = this.view.getInt32(this.pos, true); this.pos += 4; return v; };
  Reader.prototype.f64 = function () { this.ensure(8); var v = this.view.getFloat64(this.pos, true); this.pos += 8; return v; };
  Reader.prototype.bytes = function (n) {
    if (!(n >= 0)) err("longitud negativa");
    this.ensure(n);
    var b = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return b;
  };
  Reader.prototype.ascii = function (n) {
    if (!(n >= 0)) err("longitud negativa");
    this.ensure(n);
    var s = utf8Decode(this.buf, this.pos, n);
    this.pos += n;
    return s;
  };

  /* u32 empaquetado en como mucho 5 bytes; el sexto se rechaza. */
  Reader.prototype.varint = function () {
    var result = 0, shift = 0, b, n = 0;
    do {
      this.ensure(1);
      b = this.buf[this.pos++];
      n++;
      if (n > 5) err("varint demasiado largo");
      result += (b & 0x7F) * Math.pow(2, shift);
      shift += 7;
    } while (b & 0x80);
    if (result > 4294967295) err("varint fuera de rango");
    return result >>> 0;
  };

  Reader.prototype.svarint = function () {
    var x = this.varint();
    return (x >>> 1) ^ -(x & 1);
  };

  function bitsCount(n) { return Math.ceil(n / 8); }
  function isNullBit(bitmap, i) { return ((bitmap[i >> 3] >> (i & 7)) & 1) === 1; }

  /* ---------------- Inferencia de tipos ---------------- */

  var DECLARED = {
    string: T_STRING,
    date: T_STRING,
    boolean: T_BOOL,
    bool: T_BOOL,
    integer: T_INT32,
    int: T_INT32,
    number: T_FLOAT64,
    float: T_FLOAT64,
    array: T_JSON,
    object: T_JSON
  };

  /**
   * El tipo de una columna: el declarado en el esquema manda; si no hay, se
   * infiere mirando todos los valores (nunca solo el primero: una columna con
   * enteros y decimales debe ser float64).
   */
  function inferType(rows, field, declared) {
    if (declared && DECLARED[declared]) {
      var d = DECLARED[declared];
      var all = true;
      var allInt = true;
      for (var i = 0; i < rows.length; i++) {
        var v = rows[i][field];
        if (v === null || v === undefined) continue;
        if (d === T_STRING) { if (typeof v !== "string") { all = false; break; } }
        else if (d === T_BOOL) { if (typeof v !== "boolean") { all = false; break; } }
        else if (d === T_INT32) {
          if (typeof v !== "number" || v !== Math.floor(v) || Math.abs(v) >= 2147483648) { all = false; break; }
        } else if (d === T_FLOAT64) {
          if (typeof v !== "number") { all = false; break; }
          if (v !== Math.floor(v) || Math.abs(v) >= 2147483648) allInt = false;
        }
      }
      if (!all) return T_JSON; // el valor no respeta el esquema: degrada sin perder datos
      if (d === T_FLOAT64) return allInt ? T_INT32 : T_FLOAT64;
      return d;
    }

    var hasString = false, hasBool = false, hasInt = false, hasFloat = false, hasJson = false;
    for (var j = 0; j < rows.length; j++) {
      var x = rows[j][field];
      if (x === null || x === undefined) continue;
      if (typeof x === "string") hasString = true;
      else if (typeof x === "boolean") hasBool = true;
      else if (typeof x === "number") {
        if (x === Math.floor(x) && Math.abs(x) < 2147483648) hasInt = true; else hasFloat = true;
      } else hasJson = true;
    }
    if (hasJson) return T_JSON;
    if (hasString && (hasInt || hasFloat || hasBool)) return T_JSON; // mezcla: preservar tipos
    if (hasString) return T_STRING;
    if (hasBool) return T_BOOL;
    if (hasFloat) return T_FLOAT64;
    if (hasInt) return T_INT32;
    return T_NULL;
  }

  function serializeValue(v) {
    return typeof v === "string" ? v : JSON.stringify(v);
  }

  /* ---------------- Cuerpos de columna ---------------- */

  function plainBody(type, values) {
    var w = new Writer();
    var i, b;
    if (type === T_BOOL) {
      for (i = 0; i < values.length; i++) w.u8(values[i] ? 1 : 0);
    } else if (type === T_INT32) {
      for (i = 0; i < values.length; i++) w.i32(values[i] | 0);
    } else if (type === T_FLOAT64) {
      for (i = 0; i < values.length; i++) w.f64(values[i]);
    } else if (type === T_JSON) {
      for (i = 0; i < values.length; i++) {
        b = utf8Encode(JSON.stringify(values[i]));
        w.u32(b.length);
        w.bytes(b);
      }
    } else {
      for (i = 0; i < values.length; i++) {
        b = utf8Encode(serializeValue(values[i]));
        w.u32(b.length);
        w.bytes(b);
      }
    }
    return w.take();
  }

  /** Dictionary encoding para textos: diccionario + índices varint. */
  function dictBody(values) {
    var dict = [];
    var indexOf = Object.create(null);
    var indices = new Uint32Array(values.length);
    for (var i = 0; i < values.length; i++) {
      var v = values[i];
      var idx = indexOf[v];
      if (idx === undefined) {
        idx = dict.length;
        indexOf[v] = idx;
        dict.push(v);
      }
      indices[i] = idx;
    }
    var w = new Writer();
    w.u32(dict.length);
    for (var d = 0; d < dict.length; d++) {
      var b = utf8Encode(dict[d]);
      w.u16(b.length);
      w.bytes(b);
    }
    for (var k = 0; k < indices.length; k++) w.varint(indices[k]);
    return w.take();
  }

  /** Delta + zigzag varint para enteros. */
  function deltaBody(values) {
    var w = new Writer();
    var prev = 0;
    for (var i = 0; i < values.length; i++) {
      var v = values[i] | 0;
      w.svarint(i === 0 ? v : v - prev);
      prev = v;
    }
    return w.take();
  }

  /** Run-length encoding para booleanos. */
  function rleBody(values) {
    var w = new Writer();
    var runs = [];
    for (var i = 0; i < values.length; i++) {
      var v = values[i] ? 1 : 0;
      if (runs.length && runs[runs.length - 1].v === v) runs[runs.length - 1].n++;
      else runs.push({ v: v, n: 1 });
    }
    w.u32(runs.length);
    for (var r = 0; r < runs.length; r++) {
      w.u8(runs[r].v);
      w.varint(runs[r].n);
    }
    return w.take();
  }

  /** Codificaciones candidatas para un tipo; la primera es la de reserva. */
  function candidatesFor(type, values) {
    if (type === T_STRING) return [{ enc: E_DICT, body: dictBody(values) }, { enc: E_PLAIN, body: plainBody(T_STRING, values) }];
    if (type === T_INT32) return [{ enc: E_DELTA, body: deltaBody(values) }, { enc: E_PLAIN, body: plainBody(T_INT32, values) }];
    if (type === T_BOOL) return [{ enc: E_RLE, body: rleBody(values) }, { enc: E_PLAIN, body: plainBody(T_BOOL, values) }];
    return null;
  }

  /* ---------------- Codificación ---------------- */

  function encodeColumnar(data, schema) {
    var names = Object.keys(data || {});
    var collections = (schema && schema.collections) || {};
    var w = new Writer();
    w.ascii(MAGIC);
    w.u8(VERSION);
    w.u32(names.length);

    names.forEach(function (name) {
      var rows = Array.isArray(data[name]) ? data[name] : [];
      var fields = [];
      rows.forEach(function (row) {
        Object.keys(row || {}).forEach(function (k) { if (fields.indexOf(k) === -1) fields.push(k); });
      });
      var declFields = (collections[name] && collections[name].fields) || {};

      w.u16(utf8Encode(name).length);
      w.ascii(name);
      w.u32(rows.length);
      w.u16(fields.length);

      fields.forEach(function (field) {
        var type = inferType(rows, field, declFields[field]);
        w.u16(utf8Encode(field).length);
        w.ascii(field);
        w.u8(type);

        if (type === T_NULL) return;

        var bitmap = new Uint8Array(bitsCount(rows.length));
        var values = [];
        rows.forEach(function (row, i) {
          var v = row[field];
          if (v === null || v === undefined) { bitmap[i >> 3] |= (1 << (i & 7)); return; }
          values.push(v);
        });

        // Selección automática de codificación: la más pequeña, con reserva "plain".
        var enc = E_PLAIN;
        var body = null;
        if (values.length >= ADAPTIVE_MIN) {
          var cands = candidatesFor(type, values);
          if (cands) {
            body = cands[0].body;
            enc = cands[0].enc;
            for (var c = 1; c < cands.length; c++) {
              if (cands[c].body.length < body.length) { body = cands[c].body; enc = cands[c].enc; }
            }
          }
        }
        if (!body) body = plainBody(type, values);

        w.u8(enc);
        w.bytes(bitmap);
        w.bytes(body);
      });
    });

    return w.buf.subarray(0, w.len).slice().buffer;
  }

  /* ---------------- Decodificación ---------------- */

  /* Recorre una columna **sin reservar nada** (sólo para el pre-escaneo de los
   * presupuestos globales, AUD-012 H2). No valida límites: el `Reader` lanza si
   * una longitud no cabe en el buffer, y el bucle principal los valida igual.
   * Devuelve false si la codificación no se puede saltar con seguridad. */
  function saltarColumna(r, nRows, type, enc) {
    var bm = r.bytes(bitsCount(nRows)), nn = 0, i;
    for (i = 0; i < nRows; i++) if (!isNullBit(bm, i)) nn++;
    if (enc === E_PLAIN) {
      if (type === T_BOOL) r.bytes(nn);
      else if (type === T_INT32) r.bytes(nn * 4);
      else if (type === T_FLOAT64) r.bytes(nn * 8);
      else if (type === T_STRING || type === T_JSON) { for (i = 0; i < nn; i++) r.bytes(r.u32()); }
      else return false;
    } else if (enc === E_DICT) {
      if (type !== T_STRING) return false;
      var nd = r.u32(); for (i = 0; i < nd; i++) r.bytes(r.u16());
      for (i = 0; i < nn; i++) r.varint();
    } else if (enc === E_DELTA) {
      if (type !== T_INT32) return false;
      for (i = 0; i < nn; i++) r.svarint();
    } else if (enc === E_RLE) {
      if (type !== T_BOOL) return false;
      var nr = r.u32(); for (i = 0; i < nr; i++) { r.u8(); r.varint(); }
    } else return false;
    return true;
  }

  /* Suma las filas y las celdas **declaradas** sin reservar nada, para poder
   * rechazar el presupuesto global antes de materializar columnas. */
  function preescanearGlobales(buffer) {
    try {
      var r = new Reader(buffer), c, f;
      if (r.ascii(5) !== MAGIC || r.u8() !== VERSION) return null;
      var nCols = r.u32(), filas = 0, celdas = 0;
      for (c = 0; c < nCols; c++) {
        r.ascii(r.u16());
        var nr = r.u32(), nf = r.u16();
        filas += nr;
        celdas += nr * nf;
        for (f = 0; f < nf; f++) {
          r.ascii(r.u16());
          var ty = r.u8();
          if (ty !== T_NULL && !saltarColumna(r, nr, ty, r.u8())) return null;
        }
      }
      return { filas: filas, celdas: celdas };
    } catch (e) { return null; }
  }

  function decodeColumnar(buffer, limitesExtra) {
    var lim = mezclarLimites(limitesExtra);
    var r = new Reader(new Uint8Array(buffer), lim);
    var magic = r.ascii(5);
    if (magic !== MAGIC) err("cabecera desconocida '" + magic + "'");
    var version = r.u8();
    if (version !== VERSION) err("versión no soportada " + version);

    var nCols = r.u32();
    if (nCols > lim.colecciones) err("demasiadas colecciones (" + nCols + ")");
    var out = {};
    // Presupuestos **globales** del documento (AUD-012 H2). Se acumulan al leer
    // cada cabecera y se comprueban antes de reservar nada.
    var filasTotal = 0, celdasTotal = 0;
    /* Pre-escaneo: si se puede, el presupuesto global se rechaza **antes** de
     * reservar nada. Sin él, un documento que supera el total en la última
     * colección ya materializó las anteriores (~284 MB medidos). */
    var pre = preescanearGlobales(new Uint8Array(buffer));
    if (pre) {
      if (pre.filas > lim.filasTotal) {
        err("el documento supera el presupuesto global de filas (" + lim.filasTotal + ")");
      }
      if (pre.celdas > lim.celdasTotal) {
        err("el documento supera el presupuesto global de celdas (" + lim.celdasTotal + ")");
      }
    }
    for (var c = 0; c < nCols; c++) {
      var nameLen = r.u16();
      if (nameLen > lim.nombre) err("nombre de colección demasiado largo");
      var name = r.ascii(nameLen);
      var nRows = r.u32();
      if (nRows > lim.filas) err("demasiadas filas (" + nRows + ")");
      var nFields = r.u16();
      if (nFields > lim.campos) err("demasiados campos (" + nFields + ")");
      // Presupuesto agregado filas×campos: se valida antes de leer nombres ni
      // de reservar columnas. Sin él, las cotas por campo no impiden la
      // expansión (p. ej. 4096 campos × 2 M de filas).
      if (nRows > 0 && nFields > lim.celdas / nRows) {
        err("colección supera el presupuesto de celdas");
      }
      /* Presupuestos **globales** del documento (AUD-012 H2). Se comprueban una
       * vez por colección y antes de reservar ninguna columna: así, un documento
       * que declare 4096 colecciones no puede acumular 4096 presupuestos
       * individuales. (El acumulador no puede ir dentro del bucle de campos:
       * sumaría `nFields` veces la misma colección.) */
      var celdasColeccion = nRows * nFields;
      if (filasTotal + nRows > lim.filasTotal) {
        err("el documento supera el presupuesto global de filas (" + lim.filasTotal + ")");
      }
      if (celdasTotal + celdasColeccion > lim.celdasTotal) {
        err("el documento supera el presupuesto global de celdas (" + lim.celdasTotal + ")");
      }
      filasTotal += nRows;
      celdasTotal += celdasColeccion;
      var columns = [];
      for (var f = 0; f < nFields; f++) {
        var fieldLen = r.u16();
        if (fieldLen > lim.nombre) err("nombre de campo demasiado largo");
        var field = r.ascii(fieldLen);
        var type = r.u8();
        var values = new Array(nRows);
        if (type !== T_NULL) {
          var enc = r.u8();
          // El bitmap necesita 1 bit por fila: si no cabe en lo que queda del
          // buffer, el contador de filas miente y no se debe reservar nada.
          if (bitsCount(nRows) > r.restante()) err("bitmap no respaldado por el buffer");
          var bitmap = r.bytes(bitsCount(nRows));
          var i, v;

          if (enc === E_DICT) {
            if (type !== T_STRING) err("dictionary sobre tipo " + type);
            var nDict = r.u32();
            if (nDict > lim.diccionario) err("diccionario demasiado grande (" + nDict + ")");
            var dict = new Array(nDict);
            for (i = 0; i < nDict; i++) {
              var dl = r.u16();
              if (dl > lim.valor) err("valor de diccionario demasiado largo");
              dict[i] = utf8Decode(r.bytes(dl), 0, dl);
            }
            for (i = 0; i < nRows; i++) {
              if (isNullBit(bitmap, i)) { values[i] = null; continue; }
              var idx = r.varint();
              if (idx >= nDict) err("índice de diccionario fuera de rango");
              values[i] = dict[idx];
            }
          } else if (enc === E_DELTA) {
            if (type !== T_INT32) err("delta sobre tipo " + type);
            var prev = 0;
            for (i = 0; i < nRows; i++) {
              if (isNullBit(bitmap, i)) { values[i] = null; continue; }
              prev += r.svarint();
              // El tipo es int32: la suma acumulada no puede salirse del rango.
              if (prev < -2147483648 || prev > 2147483647) err("delta fuera de rango int32");
              values[i] = prev;
            }
          } else if (enc === E_RLE) {
            if (type !== T_BOOL) err("rle sobre tipo " + type);
            var nRuns = r.u32();
            if (nRuns > nRows) err("demasiados tramos rle (" + nRuns + ")");
            var noNulos = 0;
            for (i = 0; i < nRows; i++) if (!isNullBit(bitmap, i)) noNulos++;
            // Los tramos se validan antes de usarse: valores 0/1, longitud no
            // nula y suma exacta sobre los valores no nulos.
            var runs = new Array(nRuns), cubiertos = 0;
            for (i = 0; i < nRuns; i++) {
              var rv = r.u8();
              if (rv !== 0 && rv !== 1) err("rle con valor distinto de 0/1");
              var rl = r.varint();
              if (rl === 0) err("rle con tramo de longitud 0");
              runs[i] = { v: rv === 1, n: rl };
              cubiertos += rl;
            }
            if (cubiertos !== noNulos) err("rle no cubre exactamente los valores no nulos");
            var ri = 0, pending = 0, runVal = false;
            for (i = 0; i < nRows; i++) {
              if (isNullBit(bitmap, i)) { values[i] = null; continue; }
              if (pending === 0) { runVal = runs[ri].v; pending = runs[ri].n; ri++; }
              values[i] = runVal;
              pending--;
            }
          } else if (enc === E_PLAIN) {
            if (type === T_BOOL) {
              for (i = 0; i < nRows; i++) {
                if (isNullBit(bitmap, i)) { values[i] = null; continue; }
                var b = r.u8();
                if (b !== 0 && b !== 1) err("booleano PLAIN inválido (byte " + b + ")");
                values[i] = b === 1;
              }
            } else if (type === T_INT32) {
              for (i = 0; i < nRows; i++) values[i] = isNullBit(bitmap, i) ? null : r.i32();
            } else if (type === T_FLOAT64) {
              for (i = 0; i < nRows; i++) values[i] = isNullBit(bitmap, i) ? null : r.f64();
            } else if (type === T_JSON) {
              for (i = 0; i < nRows; i++) {
                if (isNullBit(bitmap, i)) { values[i] = null; continue; }
                var jlen = r.u32();
                if (jlen > lim.valor) err("valor JSON demasiado largo");
                var js = utf8Decode(r.bytes(jlen), 0, jlen);
                try { values[i] = JSON.parse(js); } catch (e) { values[i] = js; }
              }
            } else {
              for (i = 0; i < nRows; i++) {
                if (isNullBit(bitmap, i)) { values[i] = null; continue; }
                var slen = r.u32();
                if (slen > lim.valor) err("valor de texto demasiado largo");
                values[i] = utf8Decode(r.bytes(slen), 0, slen);
              }
            }
          } else {
            err("codificación no soportada " + enc);
          }
        } else {
          for (var n = 0; n < nRows; n++) values[n] = null;
        }
        columns.push({ field: field, values: values });
      }
      var rows = [];
      for (var row = 0; row < nRows; row++) {
        var obj = {};
        columns.forEach(function (col) { ponerPropiedad(obj, col.field, col.values[row]); });
        rows.push(obj);
      }
      ponerPropiedad(out, name, rows);
    }
    if (r.pos !== r.buf.length) err("bytes sobrantes");
    return out;
  }

  /* ---------------- Base64 ---------------- */

  function bytesToBase64(bytes) {
    var binary = "";
    var CHUNK = 0x8000;
    for (var i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    if (typeof btoa === "function") return btoa(binary);
    return Buffer.from(binary, "binary").toString("base64");
  }

  function base64ToBytes(str) {
    var clean = String(str).replace(/\s+/g, "");
    if (typeof atob === "function") {
      var binary = atob(clean);
      var out = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
      return out;
    }
    return new Uint8Array(Buffer.from(clean, "base64"));
  }

  /* ---------------- gzip ---------------- */

  function gzip(input) {
    var bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (typeof require === "function") {
      try {
        var zlib = require("zlib");
        if (zlib && zlib.gzipSync) {
          var gz = zlib.gzipSync(Buffer.from(bytes));
          return Promise.resolve(new Uint8Array(gz).buffer);
        }
      } catch (e) { /* sigue por CompressionStream */ }
    }
    if (typeof CompressionStream !== "function") return Promise.reject(new Error("LWDCodec: gzip no disponible"));
    var cs = new CompressionStream("gzip");
    var stream = new Blob([bytes]).stream().pipeThrough(cs);
    return new Response(stream).arrayBuffer();
  }

  /* ---------------- inflado DEFLATE/GZIP propio ----------------
   * Motivo: en Firefox 159, `Blob.stream().pipeThrough(new
   * DecompressionStream("gzip"))` tarda ~21 s en descomprimir 0,4 KB (Chromium:
   * 49 ms). El inflador siguiente es determinista, sin dependencias y con
   * límite de salida (bomba de compresión) y verificación de CRC32/ISIZE.
   */
  var GZIP_MAX = 256 * 1024 * 1024;

  function crc32(u8) {
    var table = crc32.table;
    if (!table) {
      table = crc32.table = new Uint32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        table[n] = c >>> 0;
      }
    }
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) crc = ((crc >>> 8) ^ table[(crc ^ u8[i]) & 0xFF]) >>> 0;
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  var LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  var LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  var DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  var DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  var CLC_ORD = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

  function buildHuff(lengths) {
    var counts = new Array(16), i;
    for (i = 0; i < 16; i++) counts[i] = 0;
    for (i = 0; i < lengths.length; i++) counts[lengths[i]]++;
    // `symbols` va ordenado por longitud: los códigos de longitud 0 no ocupan
    // sitio, así que offs[1] = 0 (y offs[len] = suma de counts[1..len-1]).
    var offs = new Array(16), total;
    offs[0] = 0; offs[1] = 0;
    for (i = 1; i < 15; i++) offs[i + 1] = offs[i] + counts[i];
    total = offs[15] + counts[15];
    var symbols = new Array(total), cursor = offs.slice(0, 16);
    for (i = 0; i < lengths.length; i++) {
      var l = lengths[i];
      if (l) symbols[cursor[l]++] = i;
    }
    return { counts: counts, symbols: symbols };
  }

  /* AUD-014 (H14): antes el inflador guardaba la salida en un array normal de
   * JS (`[]` + `push`). Cada byte ocupaba un número con su etiqueta, así que un
   * output de 256 MiB consumía bastantes cientos de MB de verdad: el límite de
   * *bytes* no acotaba la *memoria*. Aquí el buffer es tipado y crece por
   * duplicación, de modo que el consumo está acotado por una constante pequeña
   * (≈2× la salida) y no por una amplificación de estructuras JS. */
  /* AUD-015/016 (H14): registro de asignaciones del inflador.
   *
   * `performance.memory` no mide los buffers externos y no existe en
   * Firefox/WebKit, así que la evidencia de «ninguna ruta asigna por encima
   * del presupuesto» se toma de aquí. La clave es `concurrente`: el **máximo de
   * bytes vivos a la vez** (entrada + buffers de salida + el trozo que se está
   * copiando). `pico` es el mayor buffer **individual**, y `transitorio` el
   * mayor solape (viejo + nuevo) durante una ampliación o copia: `concurrente`
   * sí representa el total, `pico` no.
   *
   * Presupuesto máximo real (AUD-017, **corregido tras `0.2.6`**):
   *   - **Ninguna ruta pre-reserva el ISIZE declarado.** La capacidad crece con
   *     lo que el cuerpo produce, así que una entrada pequeña no puede provocar
   *     una reserva grande. El ISIZE se usa solo como **techo** (nunca por
   *     encima de lo declarado) y como comprobación final.
   *   - un **único buffer** nunca supera `min(GZIP_MAX, ISIZE)`.
   *   - **Pico concurrente < 2× la salida + la entrada.** Demostración:
   *     · ruta gzip: al terminar se verifica `salida === ISIZE`, así que la
   *       capacidad nunca pasa de la salida. Un salto deja vivos `viejo` y
   *       `nuevo`, con `viejo < salida` y `nuevo ≤ salida` → solape < 2× salida.
   *     · `leerLimitado`: el crecimiento es **exacto** por bloque
   *       (`nuevo = len + bloque`), con `viejo < nuevo ≤ salida`.
   *     · la copia final de `aUint8()` solo ocurre si `capacidad > salida`, y
   *       entonces `capacidad ≤ salida` por lo anterior: en la ruta gzip no hay
   *       copia (`cap === len`).
   *     El peor caso está en `salida = 2^k + 1`: el último salto pasa de `2^k` a
   *     `2^k + 1` y el solape es `2^(k+1) + 1` ≈ 2× la salida. Las pruebas de
   *     frontera H14-T11 (byte a byte) y H14-T12 (por bloque) lo verifican.
   *     *(La cifra «1,5×» de `0.2.6` era el **mejor** caso —salida `2^k`—, no el
   *     peor; se corrige aquí.)* */
  var registroInflado = {
    reservado: 0, pico: 0, transitorio: 0, ampliaciones: 0, copias: 0,
    concurrente: 0, entrada: 0
  };
  var vivas = 0; // bytes de buffers que están vivos ahora mismo
  function reiniciarRegistroInflado() {
    registroInflado.reservado = 0;
    registroInflado.pico = 0;
    registroInflado.transitorio = 0;
    registroInflado.ampliaciones = 0;
    registroInflado.copias = 0;
    registroInflado.concurrente = 0;
    registroInflado.entrada = 0;
    vivas = 0;
  }
  function reservarBuf(n) {
    vivas += n;
    if (vivas > registroInflado.concurrente) registroInflado.concurrente = vivas;
    if (n > registroInflado.pico) registroInflado.pico = n;
  }
  function soltarBuf(n) { vivas -= n; }
  function fijarEntrada(n) {
    registroInflado.entrada = n;
    vivas += n;
    if (vivas > registroInflado.concurrente) registroInflado.concurrente = vivas;
  }
  function notarTrozo(n) {
    var solape = vivas + n;
    if (solape > registroInflado.transitorio) registroInflado.transitorio = solape;
    if (solape > registroInflado.concurrente) registroInflado.concurrente = solape;
  }
  function estadisticasDeInflado() {
    return {
      reservado: registroInflado.reservado,
      pico: registroInflado.pico,
      transitorio: registroInflado.transitorio,
      ampliaciones: registroInflado.ampliaciones,
      copias: registroInflado.copias,
      concurrente: registroInflado.concurrente,
      entrada: registroInflado.entrada,
      presupuesto: GZIP_MAX
    };
  }

  function BufAcotado(capInicial, tope, mensaje) {
    var cap = capInicial || 4096;
    var topeCap = (typeof tope === "number" && tope >= 0) ? tope : Infinity;
    if (cap > topeCap) cap = topeCap;
    var aviso = mensaje || "salida inflada demasiado grande";
    var buf = new Uint8Array(cap);
    var len = 0;
    registroInflado.reservado = cap;
    reservarBuf(cap);
    function reemplazar(nuevoCap) {
      if (nuevoCap > topeCap) err(aviso);
      /* El buffer viejo y el nuevo coexisten durante la copia: es el solape. */
      registroInflado.transitorio = Math.max(registroInflado.transitorio, cap + nuevoCap);
      registroInflado.ampliaciones += 1;
      var viejo = cap;
      reservarBuf(nuevoCap);            // el nuevo vive mientras copia
      var nb = new Uint8Array(nuevoCap);
      nb.set(buf.subarray(0, len));
      buf = nb;
      cap = nuevoCap;
      soltarBuf(viejo);                 // el viejo queda libre tras la copia
      registroInflado.reservado = cap;
    }
    return {
      get length() { return len; },
      get capacidad() { return cap; },
      byteEn: function (i) { return buf[i]; },
      push: function (b) {
        if (len === cap) {
          if (cap >= topeCap) err(aviso);
          /* Duplicar minimiza el peor solape (último salto: mitad + total). */
          reemplazar(Math.min(topeCap, Math.max(cap * 2, len + 1)));
        }
        buf[len++] = b;
      },
      /* Crecimiento **exacto**: `pushBloque` sabe cuánto necesita, así que no
       * reserva de más y al terminar `cap === len`: no hace falta copia final.
       * AUD-015 (H14): copiar antes de medir permitía que un solo bloque por
       * encima del presupuesto se materializara entero. */
      pushBloque: function (u8) {
        if (len + u8.length > topeCap) err(aviso);
        notarTrozo(u8.length);          // el trozo entrante convive con el buffer
        if (len + u8.length > cap) reemplazar(len + u8.length);
        buf.set(u8, len);
        len += u8.length;
      },
      /* Sin copia cuando la capacidad ya es exacta (gzip con ISIZE conocido y
       * `leerLimitado` cuando el último bloque encaja justo). */
      aUint8: function () {
        if (cap === len) return buf;
        registroInflado.copias += len;
        notarTrozo(len);                // la copia convive con el buffer interno
        var copia = buf.slice(0, len);
        return copia;
      }
    };
  }

  function inflateRaw(data, start, isize) {
    var pos = start, bitbuf = 0, bitcnt = 0;
    /* AUD-017 (H14): el ISIZE **no** se usa para pre-reservar. Se usa solo como
     * techo: la capacidad crece con lo que el cuerpo produce, de forma que una
     * entrada pequeña con un ISIZE enorme no reserva nada desproporcionado.
     * ISIZE 0 significa salida vacía: cualquier byte se rechaza al momento. */
    var tope = GZIP_MAX;
    var aviso = "salida inflada demasiado grande";
    if (isize > 0) {
      if (isize > GZIP_MAX) err("salida inflada demasiado grande");
      tope = isize;
      aviso = "la salida supera el tamaño declarado por ISIZE";
    } else if (isize === 0) {
      tope = 0;
      aviso = "ISIZE declara 0 pero la salida no es vacía";
    }
    var out = BufAcotado(4096, tope, aviso);
    function bits(n) {
      while (bitcnt < n) {
        if (pos >= data.length) err("deflate truncado");
        bitbuf += data[pos++] * Math.pow(2, bitcnt);
        bitcnt += 8;
      }
      var v = bitbuf & ((1 << n) - 1);
      bitbuf = Math.floor(bitbuf / Math.pow(2, n));
      bitcnt -= n;
      return v;
    }
    function decode(h) {
      var code = 0, first = 0, index = 0;
      for (var len = 1; len <= 15; len++) {
        code |= bits(1);
        var count = h.counts[len];
        if (code - first < count) return h.symbols[index + (code - first)];
        index += count;
        first = (first + count) * 2;
        code *= 2;
      }
      err("deflate: código Huffman inválido");
    }
    function need(n) {
      if (out.length + n > GZIP_MAX) err("salida inflada demasiado grande");
    }
    var lit, dist, i, last, type, s;
    for (;;) {
      last = bits(1);
      type = bits(2);
      if (type === 0) {
        bitbuf = 0; bitcnt = 0;
        if (pos + 4 > data.length) err("deflate: bloque stored truncado");
        var len = data[pos] | (data[pos + 1] << 8);
        var nlen = data[pos + 2] | (data[pos + 3] << 8);
        pos += 4;
        if ((len ^ 0xFFFF) !== nlen) err("deflate: NLEN inválido");
        need(len);
        if (pos + len > data.length) err("deflate: stored fuera de rango");
        for (i = 0; i < len; i++) out.push(data[pos++]);
      } else if (type === 1 || type === 2) {
        if (type === 1) {
          var L = [], D = [];
          for (i = 0; i < 144; i++) L.push(8);
          for (; i < 256; i++) L.push(9);
          for (; i < 280; i++) L.push(7);
          for (; i < 288; i++) L.push(8);
          for (i = 0; i < 30; i++) D.push(5);
          lit = buildHuff(L); dist = buildHuff(D);
        } else {
          var hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
          var cl = [], j;
          for (j = 0; j < 19; j++) cl[j] = 0;
          for (j = 0; j < hclen; j++) cl[CLC_ORD[j]] = bits(3);
          var clh = buildHuff(cl);
          var lens = [], k = 0;
          while (k < hlit + hdist) {
            s = decode(clh);
            if (s < 16) { lens.push(s); k++; }
            else if (s === 16) {
              if (!k) err("deflate: repeat sin anterior");
              var r = bits(2) + 3, prev = lens[k - 1];
              for (j = 0; j < r; j++) lens.push(prev);
              k += r;
            } else if (s === 17) {
              var r2 = bits(3) + 3;
              for (j = 0; j < r2; j++) lens.push(0);
              k += r2;
            } else {
              var r3 = bits(7) + 11;
              for (j = 0; j < r3; j++) lens.push(0);
              k += r3;
            }
          }
          if (lens[256] === 0) err("deflate: sin código de fin");
          lit = buildHuff(lens.slice(0, hlit));
          dist = buildHuff(lens.slice(hlit));
        }
        for (;;) {
          s = decode(lit);
          if (s === 256) break;
          if (s < 256) { need(1); out.push(s); continue; }
          var li = s - 257;
          if (li >= LEN_BASE.length) err("deflate: longitud inválida");
          var length = LEN_BASE[li] + bits(LEN_EXTRA[li]);
          var ds = decode(dist);
          if (ds >= DIST_BASE.length) err("deflate: distancia inválida");
          var d = DIST_BASE[ds] + bits(DIST_EXTRA[ds]);
          if (d > out.length) err("deflate: distancia fuera de rango");
          need(length);
          for (i = 0; i < length; i++) out.push(out.byteEn(out.length - d));
        }
      } else {
        err("deflate: tipo de bloque inválido");
      }
      if (last) break;
    }
    bitbuf = 0; bitcnt = 0;
    return out;
  }

  function inflateGzip(input) {
    var u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
    fijarEntrada(u8.length); // el gzip de entrada vive mientras se infla
    if (u8.length < 18) err("gzip truncado");
    if (u8[0] !== 0x1F || u8[1] !== 0x8B) err("gzip: magic inválido");
    if (u8[2] !== 8) err("gzip: método no soportado");
    var flg = u8[3];
    var pos = 10;
    if (flg & 4) {
      if (pos + 2 > u8.length) err("gzip: FEXTRA truncado");
      var xlen = u8[pos] | (u8[pos + 1] << 8);
      pos += 2 + xlen;
    }
    if (flg & 8) { while (pos < u8.length && u8[pos] !== 0) pos++; pos++; }
    if (flg & 16) { while (pos < u8.length && u8[pos] !== 0) pos++; pos++; }
    if (flg & 2) pos += 2;
    if (pos + 8 > u8.length) err("gzip: cola truncada");
    var tail = u8.subarray(u8.length - 8);
    // `>>> 0`: el OR de bits de JS es int32 con signo y un CRC con el byte alto
    // >= 0x80 saldría negativo, rompiendo la comparación.
    var wantCrc = (tail[0] | (tail[1] << 8) | (tail[2] << 16) | (tail[3] * 0x1000000)) >>> 0;
    var wantSize = (tail[4] | (tail[5] << 8) | (tail[6] << 16) | (tail[7] * 0x1000000)) >>> 0;
    /* AUD-015 (H14): el ISIZE del gzip acota la salida. Si declara más de
     * `GZIP_MAX`, se rechaza **antes** de inflar; si declara menos, el buffer
     * nunca pasa de esa capacidad (y si la salida coincide, no hay copia
     * final). Evita tanto la sobre-asignación como el copiaón. */
    if (wantSize > GZIP_MAX) err("salida inflada demasiado grande");
    var out = inflateRaw(u8, pos, wantSize);
    var bytes = out.aUint8();
    if ((bytes.length % 0x100000000) !== wantSize) err("gzip: ISIZE no coincide");
    if (crc32(bytes) !== wantCrc) err("gzip: CRC32 no coincide");
    return bytes;
  }

  function leerLimitado(stream) {
    var Lector = stream.getReader();
    var out = BufAcotado(4096, GZIP_MAX);
    return (function siguiente() {
      return Lector.read().then(function (paso) {
        if (paso.done) return out.aUint8().buffer;
        registroInflado.entrada += paso.value.byteLength;
        /* AUD-015 (H14): la comprobación va **antes** de la copia. Un bloque que
         * supere el presupuesto se rechaza sin llegar a materializarse. */
        if (out.length + paso.value.byteLength > GZIP_MAX) {
          return Lector.cancel().then(function () {
            err("salida inflada demasiado grande");
          }, function () {
            err("salida inflada demasiado grande");
          });
        }
        out.pushBloque(paso.value);
        return siguiente();
      });
    })();
  }

  function ungzip(input) {
    var bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    /* AUD-015/016 (H14): un único inflador, el propio, en Node y en el
     * navegador. Antes Node usaba `zlib.gunzipSync` (duplicaba el buffer y
     * dejaba viejo y nuevo vivos) y ambos caían a `DecompressionStream` cuando
     * el inflador propio fallaba: eso **re-inflaba** y, peor, enmascaraba el
     * motivo real con el error de la API. El inflador propio es determinista,
     * cubre todo el formato (stored, Huffman fijo y dinámico, FEXTRA, FNAME,
     * FCOMMENT, FHCRC), está verificado contra `zlib` y tiene el mismo límite.
     * Si falla, se propaga el motivo de verdad. */
    try {
      return Promise.resolve(inflateGzip(bytes).buffer);
    } catch (err) {
      return Promise.reject(err);
    }
  }

  /* ---------------- API combinada ---------------- */

  function pack(data, options) {
    options = options || {};
    var buf = encodeColumnar(data, options.schema);
    if (!options.gzip) return Promise.resolve(bytesToBase64(new Uint8Array(buf)));
    return gzip(buf).then(function (gz) { return bytesToBase64(new Uint8Array(gz)); });
  }

  function unpack(text, options) {
    options = options || {};
    // Siempre asíncrono: la validación de cabecera solía lanzar síncronamente
    // cuando `gzip:false`, y una API que a veces rechaza y a veces lanza no es
    // implementable de forma uniforme (WPT: `promise_rejects_exactly`).
    return Promise.resolve().then(function () {
      var bytes = base64ToBytes(text);
      return options.gzip
        ? ungzip(bytes).then(function (raw) { return decodeColumnar(raw); })
        : decodeColumnar(bytes);
    });
  }

  /* --- Estado completo del documento (datos columnares + cabecera JSON) --- */

  var STATE_MAGIC = "LWD2S";

  function packState(state, options) {
    options = options || {};
    var head = {
      format: state.format || "livewebdoc",
      version: state.version || "0.2",
      meta: state.meta || {},
      schema: state.schema || { collections: {} },
      provenance: state.provenance || {},
      views: state.views || [],
      // CRDT (Ola 3): estampas y nodo. Ausente en estados previos.
      crdt: state.crdt || {},
      nodeId: state.nodeId || null
    };
    return pack(state.data || {}, { gzip: options.gzip, schema: head.schema }).then(function (b64) {
      var h = JSON.stringify(head);
      return STATE_MAGIC + "|" + h.length + "|" + h + "|" + b64;
    });
  }

  function unpackState(text, options) {
    options = options || {};
    var s = String(text);
    if (s.indexOf(STATE_MAGIC + "|") !== 0) {
      return Promise.reject(new Error("LWDCodec: estado de documento no reconocido"));
    }
    var p2 = s.indexOf("|", STATE_MAGIC.length + 1);
    var len = parseInt(s.slice(STATE_MAGIC.length + 1, p2), 10);
    var head = JSON.parse(s.slice(p2 + 1, p2 + 1 + len));
    var b64 = s.slice(p2 + 1 + len + 1);
    return unpack(b64, { gzip: options.gzip }).then(function (data) {
      head.data = data;
      return head;
    });
  }

  return {
    encodeColumnar: encodeColumnar,
    decodeColumnar: decodeColumnar,
    bytesToBase64: bytesToBase64,
    base64ToBytes: base64ToBytes,
    gzip: gzip,
    ungzip: ungzip,
    inflateGzip: inflateGzip,
    leerLimitado: leerLimitado,
    estadisticasDeInflado: estadisticasDeInflado,
    reiniciarRegistroInflado: reiniciarRegistroInflado,
    pack: pack,
    unpack: unpack,
    packState: packState,
    unpackState: unpackState,
    STATE_MAGIC: STATE_MAGIC,
    MAGIC: MAGIC,
    VERSION: VERSION,
    LIMITES: LIMITES,
    ENCODINGS: { PLAIN: E_PLAIN, DICT: E_DICT, DELTA: E_DELTA, RLE: E_RLE }
  };
});
