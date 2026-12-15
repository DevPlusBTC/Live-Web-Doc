#!/usr/bin/env node
/*!
 * Servidor estático para los demos de LiveWebDoc.
 * A diferencia de `python -m http.server`, declara `.lwd` como text/html,
 * de modo que el navegador lo renderiza (y ejecuta el runtime) en lugar de descargarlo.
 *
 * Uso: node tools/serve.js [directorio] [puerto]
 */
"use strict";

const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");

if (process.argv.includes("-h") || process.argv.includes("--ayuda") || process.argv.includes("--help")) {
  console.log("Uso: node tools/serve.js [directorio] [puerto] [--sin-csp]\n" +
    "  directorio  por defecto: examples/\n" +
    "  puerto      por defecto: 8080 (o la variable PORT)\n" +
    "  --sin-csp   desactiva la cabecera Content-Security-Policy (sólo depuración)");
  process.exit(0);
}
const root = path.resolve(process.argv[2] || path.join(__dirname, "..", "examples"));
const port = Number(process.argv[3] || process.env.PORT || 8080);
// Un .lwd ejecuta el runtime inline, así que la CSP necesita 'unsafe-inline'
// para scripts. Con runtime externo puede endurecerse a `script-src 'self'`.
// `--sin-csp` la desactiva (sólo para depuración local).
const SIN_CSP = process.argv.includes("--sin-csp");
const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "font-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'"
].join("; ");

/* Cabeceras de seguridad. `paraVisor` relaja el enmarcado: el visor aislado
 * (tools/visor.html) carga el documento en un iframe con sandbox y origen
 * opaco, y `frame-ancestors 'none'` / `X-Frame-Options` lo bloquearían. Sigue
 * sin haber `allow-same-origin`, que es lo que confina al documento.
 *
 * AUD-011 (H1): la señal `?visor=1` era un parámetro cualquiera y bastaba para
 * quitar `frame-ancestors` y `X-Frame-Options` a CUALQUIER documento servido,
 * de modo que una página externa podía enmarcarlo. Ahora se exige una capacidad
 * HMAC firmada con `LWD_VISOR_KEY`, que el visor obtiene de `/visor-clave`. */
const VISOR_KEY = process.env.LWD_VISOR_KEY || "";

function cabecerasSeguridad(paraVisor) {
  if (SIN_CSP) return {};
  const h = {
    "Content-Security-Policy": paraVisor ? CSP.replace("; frame-ancestors 'none'", "") : CSP,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer"
  };
  if (!paraVisor) h["X-Frame-Options"] = "SAMEORIGIN";
  return h;
}

/** ¿La petición lleva un token de visor válido? (HMAC de `LWD_VISOR_KEY`). */
function claveVisorValida(req) {
  if (!VISOR_KEY) return false;
  const m = String(req.url || "").match(/[?&]clave-visor=([0-9a-f]{64})\.([0-9a-f]{64})/);
  if (!m) return false;
  const esperado = crypto.createHmac("sha256", VISOR_KEY).update(m[1]).digest("hex");
  // Comparación de tiempo constante, para no filtrar el token por timing.
  return crypto.timingSafeEqual(Buffer.from(m[2], "hex"), Buffer.from(esperado, "hex"));
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".lwd": "text/html; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

/** Mejor codificación aceptada por el cliente (brotli > gzip). */
function acceptEncoding(req) {
  const ae = String(req.headers["accept-encoding"] || "");
  if (/\bbr\b/.test(ae) && typeof zlib.brotliCompressSync === "function") return "br";
  if (/\bgzip\b/.test(ae)) return "gzip";
  return null;
}

/** ETag fuerte por contenido; el sufijo distingue la representación comprimida. */
function etagDe(buf, sufijo) {
  const h = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 24);
  return "\"" + h + (sufijo ? "-" + sufijo : "") + "\"";
}

/** ¿El `If-None-Match` del cliente ya es el ETag que vamos a enviar? */
function coincideEtag(header, etag) {
  if (!header) return false;
  return String(header).split(",").map((s) => s.trim().replace(/^W\//, "")).indexOf(etag) !== -1;
}

/** Comprime sólo si el resultado es más pequeño (ahorra en los ya comprimidos). */
function comprimirSiConviene(data, codigo) {
  let out = null;
  try {
    out = codigo === "br" ? zlib.brotliCompressSync(data) : zlib.gzipSync(data, { level: 9 });
  } catch (e) { return null; }
  return out && out.length < data.length ? out : null;
}

/* Proxy de una fuente viva sin CORS.
 *
 * La portada del CSN (https://www.sismologia.cl/) no envía `Access-Control-
 * Allow-Origin`, así que un navegador no puede leerla directamente desde otro
 * origen. El documento `sismos` usa una **URL relativa** (`/proxy/csn`) y este
 * servidor la resuelve en su nombre. Sólo se proxya esa ruta: una lista blanca,
 * no un proxy abierto. */
const PROXY = {
  "/proxy/csn": {
    url: process.env.LWD_PROXY_CSN || "https://www.sismologia.cl/",
    maximo: 2 * 1024 * 1024,
    timeout: 20000,
    // La portada cambia cada pocos minutos: no se cachea en el navegador.
    cache: "no-store"
  }
};

function servirProxy(nombre, req, res) {
  const conf = PROXY[nombre];
  const origen = conf.url.split("://")[0] === "https" ? https : http;
  const upstream = origen.get(conf.url, { headers: { "User-Agent": "LiveWebDoc/0.2 (proxy de demos)" } }, (ar) => {
    const tipo = String(ar.headers["content-type"] || "text/html; charset=utf-8").split(";")[0];
    const cuerpo = [];
    let total = 0;
    ar.on("data", (c) => {
      total += c.length;
      if (total > conf.maximo) {
        // Hay que cortar también la respuesta aguas arriba: si sólo se cierra el
        // socket del cliente, la conexión con la fuente sigue leyendo.
        ar.destroy();
        req.destroy();
        return;
      }
      cuerpo.push(c);
    });
    ar.on("end", () => {
      const buf = Buffer.concat(cuerpo);
      res.writeHead(ar.statusCode || 502, Object.assign({
        "Content-Type": tipo + "; charset=utf-8",
        "Content-Length": buf.length,
        "Cache-Control": conf.cache
      }, cabecerasSeguridad()));
      res.end(buf);
    });
  });
  upstream.setTimeout(conf.timeout, () => upstream.destroy(new Error("timeout")));
  upstream.on("error", (e) => {
    res.writeHead(502, Object.assign({ "Content-Type": "text/plain; charset=utf-8" }, cabecerasSeguridad()));
    res.end("proxy: " + (e && e.message ? e.message : e));
  });
}

/* Extremo que emite la capacidad de enmarcado: `clave.token`, verificable con
 * `LWD_VISOR_KEY`. Sin la variable no se emite nada: el visor no puede abrir
 * documentos y todo queda confinado. */
function emitirClaveVisor(req, res) {
  if (!VISOR_KEY) {
    res.writeHead(404, Object.assign({ "Content-Type": "text/plain; charset=utf-8" }, cabecerasSeguridad()));
    return res.end("404 — no encontrado");
  }
  const clave = crypto.randomBytes(32).toString("hex");
  const token = crypto.createHmac("sha256", VISOR_KEY).update(clave).digest("hex");
  res.writeHead(200, Object.assign({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  }, cabecerasSeguridad()));
  res.end(JSON.stringify({ clave: clave + "." + token }));
}

/* El visor aislado vive en tools/, no en la carpeta de demos. */
function servirVisor(req, res) {
  const archivo = path.join(__dirname, "visor.html");
  fs.readFile(archivo, (err, data) => {
    if (err) {
      res.writeHead(404, Object.assign({ "Content-Type": "text/plain; charset=utf-8" }, cabecerasSeguridad()));
      return res.end("404 — no encontrado");
    }
    // El visor enmarca el documento: necesita `frame-src 'self'` (la CSP base
    // es `default-src 'none'` y bloquearía el iframe).
    const h = cabecerasSeguridad();
    h["Content-Security-Policy"] = CSP + "; frame-src 'self'";
    res.writeHead(200, Object.assign({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache, must-revalidate"
    }, h));
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  let urlPath;
  try {
    urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
  } catch (e) {
    res.writeHead(400, cabecerasSeguridad());
    return res.end("Bad request");
  }
  if (PROXY[urlPath]) return servirProxy(urlPath, req, res);
  if (urlPath === "/visor.html" || urlPath === "/visor") return servirVisor(req, res);
  if (urlPath === "/visor-clave") return emitirClaveVisor(req, res);
  if (urlPath === "/") urlPath = "/index.html";

  const paraVisor = claveVisorValida(req);
  const file = path.join(root, path.normalize(urlPath));
  if (!file.startsWith(root + path.sep) && file !== root) {
    res.writeHead(403, cabecerasSeguridad());
    return res.end("Forbidden");
  }

  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, Object.assign({ "Content-Type": "text/plain; charset=utf-8" }, cabecerasSeguridad(paraVisor)));
      return res.end("404 — no encontrado");
    }
    const ext = path.extname(file).toLowerCase();
    const mtime = fs.statSync(file).mtime.toUTCString();
    // Compresión de transporte: un .lwd de 64,6 KB baja a ~20,5 KB (gzip) y ~18,0 KB (brotli).
    const codigo = acceptEncoding(req);
    const comprimido = codigo ? comprimirSiConviene(data, codigo) : null;
    const etag = etagDe(comprimido || data, comprimido ? codigo : null);
    // `no-cache` + ETag/Last-Modified: el navegador puede guardar y revalidar
    // (304) en vez de volver a bajar el documento.
    const base = Object.assign({
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": "no-cache, must-revalidate",
      "Last-Modified": mtime,
      "ETag": etag,
      "Vary": "Accept-Encoding"
    }, cabecerasSeguridad(paraVisor));
    if (coincideEtag(req.headers["if-none-match"], etag)) {
      res.writeHead(304, base);
      return res.end();
    }
    if (comprimido) {
      res.writeHead(200, Object.assign({}, base, {
        "Content-Encoding": codigo,
        "Content-Length": comprimido.length
      }));
      return res.end(comprimido);
    }
    res.writeHead(200, Object.assign({}, base, { "Content-Length": data.length }));
    res.end(data);
  });
});

// Por defecto solo localhost: es un servidor de demos, no de producción.
// Para exponerlo en red (con proxy inverso, TLS y autenticación) usa HOST.
const HOST = process.env.HOST || "127.0.0.1";
server.listen(port, HOST, () => {
  // Con `port=0` el SO asigna uno libre: se informa del real, para que los
  // tests puedan enchufar sin escoger puertos y sin colisiones.
  const real = server.address().port;
  console.log(`LiveWebDoc server: http://${HOST}:${real}/ sirviendo ${root}`);
});
