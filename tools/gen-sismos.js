#!/usr/bin/env node
"use strict";
/*
 * Genera el CASO DE USO REAL: `examples/sismos.lwd`.
 *
 * Fuente: catálogo sísmico reubicado del Centro Sismológico Nacional
 * (Universidad de Chile), 1982 – mid-2020, 118.004 eventos.
 *   DOI:    https://doi.org/10.5281/zenodo.13146436
 *   Artículo: Potin, Ruiz, Aden-Antoniow, Madariaga & Barrientos (2024),
 *             Seismol. Res. Lett. https://doi.org/10.1785/0220240047
 *   Licencia: CC-BY-4.0
 *
 * Es un caso real, no una demo sintética: los datos no se han modificado (sólo
 * se normalizaron los nombres de columna, se derivaron `fecha`/`hora`/
 * `macrozona` y se descartó la columna `#` como clave autoincremental).
 *
 * Además, el documento incluye una colección **viva** (`vivos`) con los
 * últimos sismos publicados por el CSN en su portada, que el runtime actualiza
 * con `stream()` al pulsar «Actualizar en vivo».
 *
 *   node tools/gen-sismos.js                 # usa la caché de datasets/csn/
 *   node tools/gen-sismos.js --forzar        # re-descarga el CSV del catálogo
 *   node tools/gen-sismos.js --vivos         # re-descarga la portada del CSN
 *   node tools/gen-sismos.js --si-cache      # sólo si hay caché; si no, no
 *                                           # descarga (lo usa `build:examples`)
 *
 * La caché vive en `datasets/csn/` (no forma parte del paquete npm).
 */
const fs = require("fs");
const path = require("path");
const https = require("https");
const crypto = require("crypto");
const { build } = require("./build-lwd.js");

const RAIZ = path.join(__dirname, "..");
const DIR_DATASETS = path.join(RAIZ, "datasets", "csn");
const CSV_CATEGORIA = path.join(DIR_DATASETS, "CHILE_SEISMICITY_RELOCATED.csv");
const JSON_VIVOS = path.join(DIR_DATASETS, "vivos.json");
/* AUD-017 (H18): límites de dominio de la fuente CSN, documentados. La zona de
 * subducción de Chile alcanza ~700 km de profundidad (se deja margen a 750) y la
 * escala de magnitud no tiene terremotos registrados por encima de ~10. */
const PROFUNDIDAD_MAX_KM = 750;
const MAGNITUD_MAX = 10;

const URL_ZIP =
  "https://zenodo.org/records/13146436/files/chilean_seismic_catalogue-1982-2020-publication_release.zip?download=1";
const URL_CSN = "https://www.sismologia.cl/";
const FUENTE_CATALOGO =
  "CSN — Chilean Seismic Catalogue 1982–mid-2020 (Zenodo), DOI 10.5281/zenodo.13146436";
const FUENTE_VIVOS = "https://www.sismologia.cl/ (portada, tabla «Últimos sismos»)";

const args = new Set(process.argv.slice(2));
const FORZAR = args.has("--forzar");
const REFRESCAR_VIVOS = args.has("--vivos");
/* `--si-cache`: sólo regenera si ya existe la caché; si no, no descarga. */
const SI_CACHAR = args.has("--si-cache");

/* ---------------- descarga con tope y timeout ---------------- */

function descargar(url, { maximo = 16 * 1024 * 1024, timeout = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": "LiveWebDoc/0.2 (generador de datasets)" } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return descargar(res.headers.location, { maximo, timeout }).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error("HTTP " + res.statusCode + " en " + url));
      }
      const trozos = [];
      let total = 0;
      res.on("data", (c) => {
        total += c.length;
        if (total > maximo) {
          req.destroy();
          return reject(new Error("descarga demasiado grande (> " + maximo + " B): " + url));
        }
        trozos.push(c);
      });
      res.on("end", () => resolve(Buffer.concat(trozos)));
      res.on("error", reject);
    });
    req.setTimeout(timeout, () => { req.destroy(new Error("tiempo agotado: " + url)); });
    req.on("error", reject);
  });
}

/* ---------------- 1. catálogo histórico ---------------- */

function asegurarCatalogo() {
  if (fs.existsSync(CSV_CATEGORIA) && !FORZAR) {
    console.log("gen:sismos  catálogo: usando la caché " + path.relative(RAIZ, CSV_CATEGORIA));
    return Promise.resolve();
  }
  console.log("gen:sismos  catálogo: descargando " + URL_ZIP);
  return descargar(URL_ZIP).then((buf) => {
    // El zip es pequeño (4,6 MB) y solo contiene el CSV que nos interesa.
    // `unzip -p /dev/stdin` NO funciona con `execFileSync({ input })`: ahí la
    // entrada es un pipe y unzip necesita un fichero seekable. Se escribe un
    // temporal y se borra. (Fallo real: en un clon limpio la descarga rompía.)
    const { execFileSync } = require("child_process");
    fs.mkdirSync(DIR_DATASETS, { recursive: true });
    const temporal = path.join(DIR_DATASETS, ".descarga.zip");
    fs.writeFileSync(temporal, buf);
    try {
      const csv = extraerCSVZip(temporal);
      fs.writeFileSync(CSV_CATEGORIA, csv);
      console.log("gen:sismos  catálogo: " + (csv.length / 1024 / 1024).toFixed(2) + " MB guardados");
    } finally {
      try { fs.unlinkSync(temporal); } catch (e) { /* si no existe, no pasa nada */ }
    }
  });
}

/** Macrozona sísmica de Chile a partir de la latitud (decisión declarada). */
function macrozona(lat, lon) {
  if (lat == null || lon == null) return "sin dato";
  if (lon < -77 || lat > -17 || lat < -57) return "fuera de Chile";
  if (lat >= -25) return "Norte Grande";
  if (lat >= -30) return "Norte Chico";
  if (lat >= -37) return "Zona Central";
  if (lat >= -43) return "Zona Sur";
  return "Zona Austral";
}

function leerCatalogo() {
  const texto = fs.readFileSync(CSV_CATEGORIA, "utf8");
  const lineas = texto.split(/\r?\n/).slice(1).filter(Boolean);
  const filas = lineas.map((linea) => {
    const p = linea.split(",");
    const anio = Number(p[1]);
    const mes = Number(p[2]);
    const dia = Number(p[3]);
    const hora = Number(p[4]);
    const minuto = Number(p[5]);
    const segundo = Number(p[6]);
    const lon = Number(p[7]);
    const lat = Number(p[8]);
    const profundidad = Number(p[9]);
    const rms = Number(p[10]);
    const magnitud = p[11] === "" ? null : Number(p[11]);
    // El CSV real trae espacios al final (p. ej. "W "); se recortan.
    const tipo = (p[12] || "xx").trim() || "xx";
    // El catálogo del CSN expresa el tiempo de origen en UTC. Verificado contra
    // el sismo de Maule (27F): el catálogo dice 2010-02-27 06:34:08, que es la
    // hora UTC del terremoto (03:34 local, UTC-3).
    const fecha = new Date(Date.UTC(anio, mes - 1, dia, hora, minuto, Math.floor(segundo)));
    return {
      id: Number(p[0]),
      fecha: fecha.toISOString().slice(0, 10),
      hora: String(hora).padStart(2, "0") + ":" + String(minuto).padStart(2, "0"),
      anio: anio,
      lat: lat,
      lon: lon,
      profundidadKm: profundidad,
      rms: rms,
      magnitud: magnitud,
      tipo: tipo,
      macrozona: macrozona(lat, lon)
    };
  });
  return { filas: filas, lineas: lineas.length };
}

/* ---------------- 2. fuente viva (portada del CSN) ---------------- */

/**
 * Parse de la portada del CSN. La tabla `sismologia` tiene filas con:
 *   <td><a href="/sismicidad/informes/2026/12/396824.html">2026-12-09 07:47:00</a><br>
 *         22 km al O de Mina Collahuasi
 *   </td><td>107 km</td><td class="magnitud">2.8</td>
 * El identificador del informe (396824) es la clave estable que asigna el CSN.
 * La hora de la portada es **local** (Chile); el catálogo histórico es UTC.
 */
/**
 * Núcleo del parse de la portada. **Autónomo a propósito**: se inyecta en el
 * documento generado (`SCRIPT`) con `filasDePortada.toString()`, de modo que la
 * actualización en vivo y la generación usan *exactamente* el mismo parser.
 * AUD-015 (H18): antes el script embebido re-implementaba las expresiones
 * regulares y podía diverger del parser de referencia.
 */
function filasDePortada(html) {
  const filas = [];
  const bloques = html.split(/<tr\b/i).slice(1);
  for (const b of bloques) {
    // Ojo: el `<` de `</a>` NO debe formar parte del match, o `resto` ya no
    // contiene la etiqueta y el parse de la plaza falla.
    const m = b.match(/href="\/sismicidad\/informes\/(\d{4})\/(\d{2})\/(\d+)\.html"\s*>([^<]+)/i);
    if (!m) continue;
    const resto = b.slice(m.index + m[0].length);
    const plaza = (resto.match(/<\/a>\s*<br>\s*([^<]+)/i) || [null, ""])[1].trim();
    const prof = (resto.match(/<\/td>\s*<td>\s*([\d.]+)\s*km\s*<\/td>/i) || [])[1];
    const mag = (resto.match(/class="magnitud"\s*>\s*([\d.]+)/i) || [])[1];
    const partes = m[4].trim().split(/\s+/); // "2026-12-09 07:47:00"
    filas.push({
      id: Number(m[3]),
      fechaLocal: partes[0],
      horaLocal: partes[1] || "",
      lugar: plaza,
      profundidadKm: prof === undefined ? null : Number(prof),
      magnitud: mag === undefined ? null : Number(mag)
    });
    if (filas.length >= 200) break; // tope de la colección viva
  }
  return filas;
}

function parsearPortada(html, opts) {
  const avisos = (opts && opts.avisos) || null;
  const filas = filasDePortada(html);
  /* AUD-013 (H11): un campo ausente no puede convertirse en un `null` mudo
   * que el documento presente como dato válido. Se registra el aviso. */
  for (const f of filas) {
    if (f.magnitud == null && avisos) avisos.push("fila " + f.id + ": sin magnitud");
    if (f.profundidadKm == null && avisos) avisos.push("fila " + f.id + ": sin profundidad");
    if (!f.lugar && avisos) avisos.push("fila " + f.id + ": sin lugar de referencia");
  }
  /* AUD-013 (H11): una portada no vacía que no produce ninguna fila es el
   * síntoma de un cambio de estructura. Antes se devolvía `[]` en silencio y
   * el documento quedaba con la colección viva vacía, aparentemente válida. */
  if (filas.length === 0 && html.trim() && avisos) {
    avisos.push("la portada no produjo ninguna fila: ¿cambió la estructura del HTML?");
  }
  return filas;
}

/* AUD-015/016/017 (H18): una respuesta no vacía pero estructural o
 * semánticamente distinta tampoco puede reemplazar la colección válida.
 * Autónoma (se inyecta con `.toString()`), y **coherente con la política
 * documental** de la colección `vivos`, que declara obligatorios `id`,
 * `fechaLocal`, `lugar`, `profundidadKm` y `magnitud`:
 *   - `id`: entero **positivo y seguro** (`Number.isSafeInteger`) y único.
 *   - `fechaLocal`: obligatoria y **real** (29 de febrero solo si existe).
 *   - `horaLocal`: opcional (la policy no la exige); si está, ha de ser real.
 *   - `lugar`: obligatorio, no vacío.
 *   - `profundidadKm` y `magnitud`: obligatorias, finitas y dentro de los
 *     límites de dominio de la fuente.
 */
function validarFilas(filas) {
  if (!Array.isArray(filas) || !filas.length) {
    throw new Error("la respuesta no produjo filas (¿estructura cambiada o fuente caída?)");
  }
  if (filas.length > 200) {
    throw new Error("la respuesta supera el tope de 200 filas (" + filas.length + ")");
  }
  var vistos = {};
  for (const f of filas) {
    if (!f || typeof f !== "object") {
      throw new Error("la respuesta trae una fila que no es un objeto");
    }
    if (typeof f.id !== "number" || !Number.isSafeInteger(f.id) || f.id <= 0) {
      throw new Error("la respuesta trae un identificador inválido (entero positivo y seguro): " + JSON.stringify(f.id));
    }
    if (vistos[f.id]) {
      throw new Error("la respuesta repite el identificador " + f.id);
    }
    vistos[f.id] = true;
    if (typeof f.fechaLocal !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(f.fechaLocal) || !fechaReal(f.fechaLocal)) {
      throw new Error("la respuesta trae una fecha local incompatible: " + JSON.stringify(f.fechaLocal));
    }
    if (f.horaLocal != null && f.horaLocal !== "") {
      if (typeof f.horaLocal !== "string" || !/^\d{2}:\d{2}(:\d{2})?$/.test(f.horaLocal) || !horaReal(f.horaLocal)) {
        throw new Error("la respuesta trae una hora local incompatible: " + JSON.stringify(f.horaLocal));
      }
    }
    if (typeof f.lugar !== "string" || !f.lugar.trim()) {
      throw new Error("la respuesta trae una fila sin lugar de referencia");
    }
    if (typeof f.profundidadKm !== "number" || !isFinite(f.profundidadKm) ||
        f.profundidadKm < 0 || f.profundidadKm > PROFUNDIDAD_MAX_KM) {
      throw new Error("la respuesta trae una profundidad fuera de dominio (0-" + PROFUNDIDAD_MAX_KM + " km): " + JSON.stringify(f.profundidadKm));
    }
    if (typeof f.magnitud !== "number" || !isFinite(f.magnitud) ||
        f.magnitud < 0 || f.magnitud > MAGNITUD_MAX) {
      throw new Error("la respuesta trae una magnitud fuera de dominio (0-" + MAGNITUD_MAX + "): " + JSON.stringify(f.magnitud));
    }
  }
  return filas;
}

function fechaReal(texto) {
  var p = texto.split("-");
  var y = Number(p[0]), m = Number(p[1]), d = Number(p[2]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  if (y < 1970 || y > 2100) return false;
  var f = new Date(Date.UTC(y, m - 1, d));
  return f.getUTCFullYear() === y && f.getUTCMonth() === m - 1 && f.getUTCDate() === d;
}

function horaReal(texto) {
  var p = texto.split(":");
  if (p.length < 2 || p.length > 3) return false;
  var h = Number(p[0]), m = Number(p[1]), s = p.length === 3 ? Number(p[2]) : 0;
  return h >= 0 && h <= 23 && m >= 0 && m <= 59 && s >= 0 && s <= 59;
}

function asegurarVivos() {
  if (fs.existsSync(JSON_VIVOS) && !REFRESCAR_VIVOS) {
    console.log("gen:sismos  vivos: usando la caché " + path.relative(RAIZ, JSON_VIVOS));
    return Promise.resolve(JSON.parse(fs.readFileSync(JSON_VIVOS, "utf8")));
  }
  console.log("gen:sismos  vivos: descargando " + URL_CSN);
  return descargar(URL_CSN, { maximo: 2 * 1024 * 1024 }).then((buf) => {
    const avisos = [];
    const vivos = parsearPortada(buf.toString("utf8"), { avisos });
    /* AUD-013 (H11): una respuesta externa incorrecta no debe transformarse
     * silenciosamente en datos aparentemente válidos. Sin filas, se falla. */
    if (!vivos.length) {
      throw new Error("gen:sismos: la portada no produjo filas (¿estructura cambiada o fuente caída?).");
    }
    validarFilas(vivos); // AUD-016 (H18): la generación tampoco publica datos inválidos
    for (const a of avisos) console.log("gen:sismos  aviso: " + a);
    fs.mkdirSync(DIR_DATASETS, { recursive: true });
    fs.writeFileSync(JSON_VIVOS, JSON.stringify(vivos, null, 2));
    console.log("gen:sismos  vivos: " + vivos.length + " sismos");
    return vivos;
  });
}

/* ---------------- 3. documento ---------------- */

function documento(catalogo, vivos, procedencia) {
  return {
    meta: {
      name: "sismos-chile-1982-2020",
      title: "Sismicidad de Chile 1982–2020 · CSN",
      description:
        "Catálogo sísmico real del Centro Sismológico Nacional (Universidad de Chile): " +
        "118.004 eventos reubicados entre 1982 y mediados de 2020, autocontenido y con una " +
        "colección viva que se actualiza desde la portada del CSN.",
      author: "Centro Sismológico Nacional (Universidad de Chile)",
      license: "CC-BY-4.0",
      lang: "es",
      policies: {
        retention: "indefinida (registro histórico)",
        redistribution: "CC-BY-4.0",
        catalogo: {
          readOnly: true,
          required: ["id", "fecha", "lat", "lon", "profundidadKm"],
          types: {
            id: "number", fecha: "date", hora: "string", anio: "number",
            lat: "number", lon: "number", profundidadKm: "number", rms: "number",
            magnitud: "number", tipo: "string", macrozona: "string"
          },
          unique: ["id"]
        },
        vivos: {
          crdt: true,
          maxRows: 200,
          required: ["id", "fechaLocal", "lugar", "profundidadKm", "magnitud"],
          types: {
            id: "number", fechaLocal: "date", horaLocal: "string",
            lugar: "string", profundidadKm: "number", magnitud: "number"
          },
          unique: ["id"]
        }
      },
      interaction: {
        queryable: true,
        cite:
          "Potin, B., Ruiz, S., Aden-Antoniow, F., Madariaga, R. y Barrientos, S. (2024). " +
          "A Revised Chilean Seismic Catalog from 1982 to Mid-2020. Seismol. Res. Lett. " +
          "https://doi.org/10.1785/0220240047 · Dataset: https://doi.org/10.5281/zenodo.13146436",
        avoid: [
          "El catálogo histórico es un piso: las réplicas posteriores a un gran terremoto están incompletas en la fuente.",
          "El catálogo histórico está en UTC; la colección viva, en hora local de Chile.",
          "No uses la magnitud como medida de intensidad percibida: depende del tipo de magnitud."
        ]
      }
    },
    schema: {
      collections: {
        catalogo: {
          key: "id",
          fields: {
            id: "number", fecha: "date", hora: "string", anio: "number",
            lat: "number", lon: "number", profundidadKm: "number", rms: "number",
            magnitud: "number", tipo: "string", macrozona: "string"
          }
        },
        vivos: {
          key: "id",
          fields: {
            id: "number", fechaLocal: "date", horaLocal: "string",
            lugar: "string", profundidadKm: "number", magnitud: "number"
          }
        }
      }
    },
    data: { catalogo: catalogo, vivos: vivos },
    provenance: {
      catalogo: {
        source: procedencia.catalogo.source,
        query: "CHILE_SEISMICITY_RELOCATED.csv · 118.004 filas · columnas: #, year, month, day, hour, minute, seconds, longitude, latitude, depth, rms, magnitude, magnitude_type",
        recovered: procedencia.catalogo.recovered,
        retrievedAt: procedencia.catalogo.retrievedAt,
        retrievedAtBasis: procedencia.catalogo.retrievedAtBasis,
        sha256: procedencia.catalogo.sha256,
        transform:
          "Se normalizaron nombres de columna y se derivaron fecha (ISO, UTC), hora (HH:MM), anio y macrozona (desde la latitud). No se modificó ningún valor.",
        license: "CC-BY-4.0",
        doi: "10.5281/zenodo.13146436",
        citation:
          "Potin, B., Ruiz, S., Aden-Antoniow, F., Madariaga, R. y Barrientos, S. (2024). " +
          "A Revised Chilean Seismic Catalog from 1982 to Mid-2020. Seismol. Res. Lett. " +
          "https://doi.org/10.1785/0220240047",
        timezone: "UTC",
        limitacion:
          "Las réplicas posteriores a un gran terremoto no están completas en la fuente (piso, no censo)."
      },
      vivos: {
        source: procedencia.vivos.source,
        query: "portada › Últimos sismos · hasta 200 filas",
        recovered: procedencia.vivos.recovered,
        retrievedAt: procedencia.vivos.retrievedAt,
        retrievedAtBasis: procedencia.vivos.retrievedAtBasis,
        sha256: procedencia.vivos.sha256,
        transform: "Se extrajo el identificador del informe, la hora local, el lugar de referencia, la profundidad y la magnitud.",
        license: "CSN (Centro Sismológico Nacional, Universidad de Chile)",
        timezone: "local (Chile)",
        limitacion: "La fuente no publica coordenadas en la portada; hay que seguir el enlace de cada informe."
      }
    },
    views: vistas(),
    body: cuerpo()
  };
}

function vistas() {
  return [
    { name: "kpi_total", target: "#kpi-total", render: "kpi", label: "Sismos del catálogo",
      definition: { from: "catalogo", select: [{ total: { fn: "count" } }] } },
    { name: "kpi_maxima", target: "#kpi-maxima", render: "kpi", label: "Magnitud máxima",
      definition: { from: "catalogo", select: [{ max: { fn: "max", field: "magnitud" } }] } },
    // Ojo: no encadenar desde `sin_medida`, que lleva `limit: 20`: el KPI
    // heredaría el límite y diría 20 en vez de los 8.694 reales. Se filtra
    // sobre la colección.
    { name: "kpi_sin_medida", target: "#kpi-sin-medida", render: "kpi", label: "Sin magnitud",
      definition: { from: "catalogo", select: [{ total: { fn: "count" } }],
        where: { magnitud: { isNull: true } } } },

    { name: "por_macrozona", target: "#tabla-macrozona", render: "table",
      description: "Sismos por macrozona (media y máximo de magnitud)",
      definition: { from: "catalogo", select: ["macrozona",
        { n: { fn: "count" } }, { media: { fn: "avg", field: "magnitud" } },
        { maxima: { fn: "max", field: "magnitud" } }],
        groupBy: ["macrozona"], orderBy: [{ field: "n", dir: "desc" }] } },

    { name: "por_anio", target: "#tabla-anio", render: "table",
      description: "Sismos por año (UTC)",
      definition: { from: "catalogo", select: ["anio", { n: { fn: "count" } }],
        groupBy: ["anio"], orderBy: [{ field: "anio", dir: "asc" }] } },

    { name: "mayores", target: "#tabla-mayores", render: "table",
      description: "Magnitud ≥ 6,0",
      definition: { from: "catalogo", select: ["fecha", "hora", "macrozona", "lat", "lon",
        "profundidadKm", "magnitud", "tipo"],
        where: { magnitud: { ">=": 6 } },
        orderBy: [{ field: "magnitud", dir: "desc" }, { field: "fecha", dir: "desc" }],
        limit: 50 } },

    { name: "superficiales", target: "#tabla-superficiales", render: "table",
      description: "Profundidad < 70 km y magnitud ≥ 5,0",
      definition: { from: "catalogo", select: ["fecha", "hora", "macrozona", "profundidadKm", "magnitud"],
        where: { $and: [{ profundidadKm: { "<": 70 } }, { magnitud: { ">=": 5 } }] },
        orderBy: [{ field: "magnitud", dir: "desc" }], limit: 50 } },

    { name: "sin_medida", target: "#tabla-sin-medida", render: "table",
      description: "Eventos sin magnitud determinada",
      definition: { from: "catalogo", select: ["fecha", "hora", "macrozona", "profundidadKm"],
        where: { magnitud: { isNull: true } },
        orderBy: [{ field: "fecha", dir: "desc" }], limit: 20 } },

    { name: "recientes", target: "#tabla-recientes", render: "table",
      description: "Los últimos eventos del catálogo (1982–2020)",
      definition: { from: "catalogo", select: ["fecha", "hora", "macrozona", "magnitud", "profundidadKm"],
        orderBy: [{ field: "fecha", dir: "desc" }], limit: 20 } },

    // Vista encadenada: se apoya en `mayores`, no en la colección.
    { name: "mayores_por_zona", target: "#tabla-mayores-zona", render: "table",
      description: "Macrozona de los sismos ≥ 6,0 (encadenada desde `mayores`)",
      fromView: "mayores", select: ["macrozona", { n: { fn: "count" } }],
      groupBy: ["macrozona"], orderBy: [{ field: "n", dir: "desc" }] },

    { name: "vivos_tabla", target: "#tabla-vivos", render: "table",
      description: "Últimos sismos publicados por el CSN (hora local)",
      definition: { from: "vivos", select: ["fechaLocal", "horaLocal", "lugar", "profundidadKm", "magnitud"],
        orderBy: [{ field: "id", dir: "desc" }], limit: 50 } }
  ];
}

function cuerpo() {
  const html = [
    "<h1>Sismicidad de Chile 1982–2020</h1>",
    "<p><strong>Caso de uso real.</strong> Este documento es el catálogo sísmico reubicado del " +
    "<a href=\"https://www.sismologia.cl/\" rel=\"noreferrer\">Centro Sismológico Nacional</a> " +
    "(Universidad de Chile): <strong>118.004 eventos</strong> entre 1982 y mediados de 2020, " +
    "empaquetados en el propio archivo, sin servidor y sin base de datos externa.</p>",
    "<p>Licencia de los datos: <strong>CC-BY-4.0</strong> · Dataset " +
    "<a href=\"https://doi.org/10.5281/zenodo.13146436\" rel=\"noreferrer\">10.5281/zenodo.13146436</a> " +
    "· Artículo <a href=\"https://doi.org/10.1785/0220240047\" rel=\"noreferrer\">10.1785/0220240047</a>.</p>",

    "<h2>El catálogo</h2>",
    "<div style=\"display:flex;gap:1rem;flex-wrap:wrap\">",
    "  <div id=\"kpi-total\"></div>",
    "  <div id=\"kpi-maxima\"></div>",
    "  <div id=\"kpi-sin-medida\"></div>",
    "</div>",
    "<h3>Por macrozona</h3>",
    "<div id=\"tabla-macrozona\"></div>",
    "<h3>Por año</h3>",
    "<div id=\"tabla-anio\"></div>",
    "<h3>Los mayores (magnitud ≥ 6,0)</h3>",
    "<div id=\"tabla-mayores\"></div>",
    "<h3>Macrozona de los mayores (vista encadenada)</h3>",
    "<div id=\"tabla-mayores-zona\"></div>",
    "<h3>Superficiales y grandes (profundidad &lt; 70 km, magnitud ≥ 5,0)</h3>",
    "<div id=\"tabla-superficiales\"></div>",
    "<h3>Sin magnitud determinada</h3>",
    "<div id=\"tabla-sin-medida\"></div>",
    "<h3>Últimos del catálogo</h3>",
    "<div id=\"tabla-recientes\"></div>",

    "<h2>En vivo desde el CSN</h2>",
    "<p>La colección <code>vivos</code> se actualiza con <code>stream()</code> leyendo la portada del CSN " +
    "a través del proxy del servidor (<code>/proxy/csn</code>): la fuente no envía cabeceras CORS, así que " +
    "el navegador no puede leerla directamente. En <code>file://</code> no hay servidor que haga de proxy y " +
    "la actualización lo avisa en lugar de fallar en silencio.</p>",
    "<p><button id=\"vivos\">Actualizar en vivo</button> <button id=\"vivos-auto\">Actualización automática (60 s)</button> " +
    "<span role=\"status\" id=\"vivos-estado\">sin iniciar</span></p>",
    "<div id=\"tabla-vivos\"></div>",

    "<h2>Procedencia y gobernanza</h2>",
    "<div id=\"procedencia\"></div>",
    "<div id=\"gobernanza\"></div>",
    "<h2>Contrato para agentes</h2>",
    "<div id=\"agente\"></div>",
    "<p role=\"status\" id=\"huella\"></p>"
  ].join("\n");
  return '<a class="lwd-skip" href="#contenido">Saltar al contenido</a>\n' +
    '<main id="contenido" tabindex="-1">\n' + html + '\n</main>\n' + SCRIPT;
}

const SCRIPT = `<script>
document.addEventListener("lwd:ready", function () {
  var lwd = document.lwd;

  function ver(vista) {
    return JSON.stringify(lwd.view(vista).rows || lwd.view(vista), null, 1);
  }

  function texto(id, obj) {
    var el = document.getElementById(id);
    if (el) el.textContent = typeof obj === "string" ? obj : JSON.stringify(obj, null, 1);
  }

  // Procedencia real, leída del propio documento.
  var p = lwd.provenanceFor("catalogo");
  texto("procedencia", "Fuente: " + p.source + "\\nRecuperado: " + p.retrievedAt +
    " (" + (p.retrievedAtBasis || "fecha no documentada") + ")" +
    "\\nLicencia: " + p.license + "\\nDOI: " + p.doi + "\\nZona horaria: " + p.timezone +
    "\\nLimitación: " + p.limitacion + "\\n\\nTransformación: " + p.transform);

  // Gobernanza: el catálogo es de solo lectura; los vivos son CRDT.
  texto("gobernanza", "catalogo → " + JSON.stringify(lwd.policyFor("catalogo")) +
    "\\nvivos → " + JSON.stringify(lwd.policyFor("vivos")));

  // Contrato de agente (lo que un agente puede consultar sin adivinar).
  texto("agente", lwd.agentContract());

  lwd.contractFingerprint().then(function (h) {
    texto("huella", "Huella del contrato: " + h.algorithm + " " + h.hex +
      "\\nValidación del catálogo: " + JSON.stringify(lwd.validate("catalogo")));
  });

  // Streaming de la portada del CSN.
  var handle = null;
  var estado = document.getElementById("vivos-estado");
  // Mismo parser que la generación (AUD-015 H18): se inyecta, no se duplica.
  var filasDePortada = ${filasDePortada.toString()};
  var validarFilas = ${validarFilas.toString()};
  var fechaReal = ${fechaReal.toString()};
  var horaReal = ${horaReal.toString()};

  function pull() {
    // URL relativa: el servidor hace de proxy (la fuente no tiene CORS).
    return fetch("/proxy/csn").then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.text();
    }).then(function (html) {
      /* AUD-015 (H18): si la respuesta es vacía o incompatible, se **falla**:
         stream() y el botón conservan la colección anterior e informan. */
      return validarFilas(filasDePortada(html));
    });
  }
  function pintarEstado() {
    if (!estado) return;
    estado.textContent = handle
      ? ("actualizado " + handle.runs + " vez · " + (handle.error || handle.last || ""))
      : "sin iniciar";
  }
  document.getElementById("vivos").addEventListener("click", function () {
    pull().then(function (filas) {
      lwd.setData("vivos", filas);
      estado.textContent = "actualizado manualmente · " + filas.length + " sismos";
    }).catch(function (e) { estado.textContent = "error: " + e.message; });
  });
  document.getElementById("vivos-auto").addEventListener("click", function () {
    if (handle) { handle.stop(); handle = null; this.textContent = "Actualización automática (60 s)"; pintarEstado(); return; }
    handle = lwd.stream("vivos", { pull: pull, interval: 60000 });
    this.textContent = "Detener actualización";
    setInterval(pintarEstado, 1000);
  });
  // Primer pintado de la colección (viene embebida en el documento).
  lwd.renderAll();
});
</` + `script>`;

/* ---------------- 4. salida ---------------- */

/** Extrae el CSV del zip de Zenodo.
 *  El zip lleva un directorio raíz con fecha, así que se localiza el CSV por
 *  sufijo (comodín de unzip), no por ruta exacta. Y `unzip -p /dev/stdin` no
 *  sirve con `execFileSync({ input })` (pipe no seekable): hace falta un
 *  fichero. Los dos fallos rompían la regeneración en un clon limpio. */
function extraerCSVZip(rutaZip) {
  const { execFileSync } = require("child_process");
  return execFileSync("unzip", ["-p", rutaZip, "*CHILE_SEISMICITY_RELOCATED.csv"], {
    maxBuffer: 64 * 1024 * 1024
  });
}

/** Fecha de recuperación determinista, **por colección**.
 *  Un `new Date()` haría que el build no fuera reproducible (y la procedencia
 *  mentiría: «recuperado hoy» aunque la caché no haya cambiado).
 *  AUD-013 (H12): antes se tomaba la caché más reciente de las dos y se la
 *  estampaba a ambas, de modo que actualizar los datos vivos cambiaba la fecha
 *  del catálogo histórico sin que este se hubiera vuelto a descargar. Cada
 *  colección informa de su propia procedencia real; si no hay caché, se marca
 *  con la fecha del build y se indica que la colección no se recuperó. */
/** Procedencia **individual** por colección (AUD-014 H17).
 *  Antes un único `hayCache` agregado y una fecha de build como sustituto
 *  dejaban ambiguo qué colección se había recuperado de verdad: si faltaba la
 *  caché de los vivos, el catálogo parecía recuperado y a la inversa, y una
 *  fecha «reciente» podía ser en realidad la del momento de compilar.
 *  Cada colección declara ahora si se recuperó, cuándo, desde dónde y con qué
 *  huella; la fecha de build va aparte y nunca se hace pasar por recuperación. */
function procedenciaDe(ruta, fuente) {
  if (!ruta || !fs.existsSync(ruta)) {
    return {
      recovered: false, retrievedAt: null,
      retrievedAtBasis: "ausente: no hay fichero local",
      source: fuente, sha256: null
    };
  }
  const bytes = fs.readFileSync(ruta);
  return {
    recovered: true,
    /* AUD-015 (H17): `retrievedAt` es el momento en que **este fichero local**
     * se escribió (su mtime), que es cuando los datos entraron en el proyecto.
     * No es una fecha que la fuente declare. `retrievedAtBasis` lo deja
     * inequívoco y `buildAt` (arriba) marca cuándo se construyó el documento. */
    retrievedAt: new Date(fs.statSync(ruta).mtimeMs).toISOString(),
    retrievedAtBasis: "mtime del fichero local (escritura de la recuperación)",
    source: fuente,
    sha256: crypto.createHash("sha256").update(bytes).digest("hex")
  };
}

function metadatosDeRecuperacion(rutas) {
  const csv = (rutas && rutas.catalogo) || CSV_CATEGORIA;
  const vivos = (rutas && rutas.vivos) || JSON_VIVOS;
  return {
    catalogo: procedenciaDe(csv, FUENTE_CATALOGO),
    vivos: procedenciaDe(vivos, FUENTE_VIVOS),
    buildAt: new Date().toISOString()
  };
}

async function main() {
  fs.mkdirSync(DIR_DATASETS, { recursive: true });
  /* Sin la caché, regenerar el caso real exige descargar el catálogo (4,6 MB)
   * de Zenodo y la portada del CSN. En la CI no hay `datasets/` y depender de
   * la red haría fallar el build: con `--si-cache` se mantiene el
   * `examples/sismos.lwd` ya versionado y se dice. `--forzar` descarga. */
  if (SI_CACHAR && !FORZAR && !fs.existsSync(CSV_CATEGORIA)) {
    console.log("gen:sismos  no está la caché datasets/csn/: se mantiene el examples/sismos.lwd versionado.");
    return;
  }
  await asegurarCatalogo();
  const cat = leerCatalogo();
  const vivos = await asegurarVivos();
  const procedencia = metadatosDeRecuperacion();

  console.log("gen:sismos  catálogo " + cat.filas.length + " filas · vivos " + vivos.length + " filas");
  const sinMedida = cat.filas.filter((f) => f.magnitud == null).length;
  console.log("gen:sismos  sin magnitud: " + sinMedida);

  const doc = documento(cat.filas, vivos, procedencia);
  // La fuente intermedia se guarda en datasets/ (no en examples/) para no
  // versionar un JSON de 19 MB: lo que se distribuye es el .lwd ya empaquetado.
  const fuente = path.join(DIR_DATASETS, "sismos-fuente.json");
  fs.writeFileSync(fuente, JSON.stringify(doc));
  await build(fuente, path.join(RAIZ, "examples", "sismos.lwd"), true);
  console.log("gen:sismos  caso real generado: examples/sismos.lwd");
}

module.exports = { extraerCSVZip, metadatosDeRecuperacion, parsearPortada, filasDePortada, validarFilas, fechaReal, horaReal, script: SCRIPT };

if (require.main === module) {
  main().catch(function (e) {
    console.error("gen:sismos: " + (e && e.stack ? e.stack : e));
    process.exit(1);
  });
}
