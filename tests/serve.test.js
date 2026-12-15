/*!
 * Servidor estático: MIME, compresión y revalidación de caché (ETag/304).
 * La CSP y los sumideros los cubre `security.test.js`.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const path = require("node:path");
const { spawn } = require("node:child_process");

const RAIZ = path.join(__dirname, "..");
/* Puerto efímero: el SO asigna uno libre, así dos ficheros de test que corren
 * en paralelo no pueden elegir el mismo y romperse. */
let PUERTO = 0;

function arrancar() {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath,
      [path.join(RAIZ, "tools", "serve.js"), path.join(RAIZ, "examples"), "0"],
      { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => {
      out += d;
      // serve.js informa del puerto real cuando se pide `0`.
      const m = /LiveWebDoc server: http:\/\/[^/]+:(\d+)\//.exec(out);
      if (m) { PUERTO = Number(m[1]); resolve(p); }
    });
    p.on("error", reject);
    setTimeout(() => reject(new Error("el servidor no arrancó")), 8000);
  });
}

function get(ruta, headers) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port: PUERTO, path: ruta, headers: headers || {} },
      (res) => {
        const chunks = [];
        res.on("data", (d) => chunks.push(d));
        res.on("end", () => resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks)
        }));
      }).on("error", reject);
  });
}

test("serve.js: ETag + Last-Modified y revalidación 304", async () => {
  const srv = await arrancar();
  try {
    const r1 = await get("/informe.lwd", { "accept-encoding": "identity" });
    assert.equal(r1.status, 200);
    assert.match(r1.headers["etag"], /^"/, "ETag presente");
    assert.ok(r1.headers["last-modified"], "Last-Modified presente");
    assert.match(String(r1.headers["cache-control"]), /no-cache/);
    assert.match(String(r1.headers["vary"] || ""), /Accept-Encoding/);

    const r2 = await get("/informe.lwd", {
      "accept-encoding": "identity",
      "if-none-match": r1.headers["etag"]
    });
    assert.equal(r2.status, 304, "segunda petición con el mismo ETag");
    assert.equal(r2.body.length, 0, "304 sin cuerpo");
    assert.equal(r2.headers["etag"], r1.headers["etag"]);
  } finally {
    srv.kill();
  }
});

function arrancarCon(envExtra) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath,
      [path.join(RAIZ, "tools", "serve.js"), path.join(RAIZ, "examples"), "0"],
      {
        stdio: ["ignore", "pipe", "pipe"],
        env: Object.assign({}, process.env, envExtra)
      });
    let out = "";
    p.stdout.on("data", (d) => {
      out += d;
      const m = /LiveWebDoc server: http:\/\/[^/]+:(\d+)\//.exec(out);
      if (m) { PUERTO = Number(m[1]); resolve({ p, out }); }
    });
    p.on("error", reject);
    setTimeout(() => reject(new Error("el servidor no arrancó")), 8000);
  });
}

test("serve.js: escucha en localhost por defecto y HOST lo cambia", async () => {
  const a = await arrancarCon({});
  try {
    assert.match(a.out, /http:\/\/127\.0\.0\.1:/, "por defecto solo localhost");
    const r = await get("/informe.lwd");
    assert.equal(r.status, 200, "sigue sirviendo en localhost");
  } finally {
    a.p.kill();
  }
  const b = await arrancarCon({ HOST: "0.0.0.0" });
  try {
    assert.match(b.out, /http:\/\/0\.0\.0\.0:/, "HOST explícito se respeta");
  } finally {
    b.p.kill();
  }
});

test("serve.js: la variante comprimida tiene su propio ETag y también revalida", async () => {
  const srv = await arrancar();
  try {
    const r1 = await get("/informe.lwd", { "accept-encoding": "gzip" });
    assert.equal(r1.status, 200);
    assert.equal(r1.headers["content-encoding"], "gzip");
    assert.match(r1.headers["etag"], /-gzip"$/);

    const r2 = await get("/informe.lwd", {
      "accept-encoding": "gzip",
      "if-none-match": r1.headers["etag"]
    });
    assert.equal(r2.status, 304, "la variante gzip también revalida");
  } finally {
    srv.kill();
  }
});
