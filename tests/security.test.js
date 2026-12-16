/*!
 * Seguridad (P0): el servidor debe enviar una CSP estricta y los documentos no
 * deben usar sumideros. El contenido del cuerpo lo verifica `agent-check`.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { spawn } = require("node:child_process");

const RAIZ = path.join(__dirname, "..");
/* Puerto efímero: el SO asigna uno libre, para que ficheros de test que corren
 * en paralelo no puedan elegir el mismo. */
let PUERTO = 0;

function arrancar(args) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath,
      [path.join(RAIZ, "tools", "serve.js"), path.join(RAIZ, "examples"), "0"].concat(args || []),
      { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => {
      out += d;
      const m = /LiveWebDoc server: http:\/\/[^/]+:(\d+)\//.exec(out);
      if (m) { PUERTO = Number(m[1]); resolve(p); }
    });
    p.on("error", reject);
    setTimeout(() => reject(new Error("el servidor no arrancó")), 8000);
  });
}

function get(ruta, puerto) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port: puerto || PUERTO, path: ruta, headers: { "accept-encoding": "identity" } },
      (res) => {
        let body = "";
        res.on("data", (d) => { body += d; });
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
      }).on("error", reject);
  });
}

test("serve.js envía una CSP estricta y cabeceras de seguridad", async () => {
  const srv = await arrancar();
  try {
    const r = await get("/informe.lwd");
    assert.equal(r.status, 200);
    assert.match(r.headers["content-type"], /text\/html/, "los .lwd se sirven como HTML");
    const csp = String(r.headers["content-security-policy"] || "");
    assert.match(csp, /default-src 'none'/, "CSP por defecto: " + csp);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /img-src 'self' data:/, 'permite el favicon del origen');
    assert.match(csp, /base-uri 'none'/);
    // 0.2.3: el visor y el documento comparten origen y el visor los enmarca;
    // una página externa sigue sin poder enmarcarlos.
    assert.match(csp, /frame-ancestors 'self'/, "anti-clickjacking en la CSP (mismo origen)");
    assert.match(csp, /script-src 'unsafe-inline'/, "el runtime inline lo exige");
    assert.equal(r.headers["x-content-type-options"], "nosniff");
    assert.equal(r.headers["x-frame-options"], "SAMEORIGIN");
    assert.equal(r.headers["referrer-policy"], "no-referrer");
  } finally {
    srv.kill();
  }
});

test("serve.js mantiene la CSP en los errores", async () => {
  const srv = await arrancar();
  try {
    const r = await get("/noexiste.lwd");
    assert.equal(r.status, 404);
    assert.match(String(r.headers["content-security-policy"] || ""), /default-src 'none'/);
    assert.equal(r.headers["x-content-type-options"], "nosniff");
  } finally {
    srv.kill();
  }
});

test("serve.js puede desactivar la CSP para depuración (--sin-csp)", async () => {
  const srv = await arrancar(["--sin-csp"]);
  try {
    const r = await get("/informe.lwd");
    assert.equal(r.status, 200);
    assert.equal(r.headers["content-security-policy"], undefined, "sin CSP");
  } finally {
    srv.kill();
  }
});

test("los cuerpos de las demos no usan sumideros", () => {
  const src = path.join(RAIZ, "examples", "src");
  const sumideros = /innerHTML|document\.write|eval\(|new Function|srcdoc|insertAdjacentHTML/;
  const malos = [];
  fs.readdirSync(src).filter((f) => f.endsWith(".json")).forEach((f) => {
    const doc = JSON.parse(fs.readFileSync(path.join(src, f), "utf8"));
    if (sumideros.test(String(doc.body || ""))) malos.push(f);
  });
  assert.deepEqual(malos, [], "demos con sumideros: " + malos.join(", "));
});
