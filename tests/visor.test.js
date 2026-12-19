/*!
 * Visor aislado (LWD-AUD-002).
 *
 * Un `.lwd` es HTML ejecutable. Para abrir un documento **no confiable**, el
 * visor (`tools/visor.html`) lo carga en un `iframe sandbox="allow-scripts"`
 * **sin** `allow-same-origin`: el navegador le asigna un origen opaco, de modo
 * que el runtime puede ejecutarse pero no toca el almacenamiento, las cookies
 * ni el DOM del origen que lo sirve.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { siPocaRam } = require("./ram");

const RAIZ = path.join(__dirname, "..");
/* Puerto efímero: el SO asigna uno libre, para que ficheros de test que corren
 * en paralelo no puedan elegir el mismo. */
let PUERTO = 0;

function arrancar() {
  return new Promise((resolve, reject) => {
    const env = Object.assign({}, process.env);
    delete env.LWD_VISOR_KEY;
    const p = spawn(process.execPath,
      [path.join(RAIZ, "tools", "serve.js"), path.join(RAIZ, "examples"), "0"],
      { stdio: ["ignore", "pipe", "pipe"], env });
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

function get(ruta, headers) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port: PUERTO, path: ruta, headers: headers || {} }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    }).on("error", reject);
  });
}

test("visor: existe, usa sandbox sin allow-same-origin y se sirve por HTTP", async () => {
  const srv = await arrancar();
  try {
    const r = await get("/visor.html");
    assert.equal(r.status, 200, "el visor se sirve");
    assert.match(r.headers["content-type"], /text\/html/);
    const sandbox = /<iframe\b[^>]*\bsandbox="([^"]*)"/.exec(r.body);
    assert.ok(sandbox, "el iframe declara sandbox");
    assert.match(sandbox[1], /allow-scripts/, "el sandbox permite scripts");
    assert.doesNotMatch(sandbox[1], /allow-same-origin/, "sin allow-same-origin no hay origen compartido");
    // 0.2.3: ya no hay capacidad que pedir; el enmarcado lo permite el origen.
    assert.doesNotMatch(r.body, /visor-clave/, "el visor ya no pide capacidad");
  } finally {
    srv.p.kill();
  }
});

test("visor: el enmarcado se restringe al mismo origen (0.2.3)", async () => {
  const srv = await arrancar();
  try {
    // El visor y el documento comparten origen: el documento puede enmarcarse
    // por el visor, pero no por una página externa.
    const normal = await get("/informe.lwd");
    assert.match(normal.headers["content-security-policy"] || "", /frame-ancestors 'self'/,
      "el documento se puede enmarcar desde el mismo origen");
    assert.equal(normal.headers["x-frame-options"], "SAMEORIGIN");

    // Un parámetro arbitrario no cambia las protecciones.
    const conParams = await get("/informe.lwd?visor=1&clave-visor=" + "0".repeat(128));
    assert.match(conParams.headers["content-security-policy"] || "", /frame-ancestors 'self'/,
      "un parámetro arbitrario no puede cambiar el enmarcado");
    assert.equal(conParams.headers["x-frame-options"], "SAMEORIGIN");

    // La capacidad pública desapareció: ya no hay nada que un tercero pueda pedir.
    const clave = await get("/visor-clave");
    assert.equal(clave.status, 404, "no existe el extremo de capacidades");
  } finally {
    srv.p.kill();
  }
});

test("visor: el visor se sirve con frame-src 'self' y sin allow-same-origin", async () => {
  const srv = await arrancar();
  try {
    const r = await get("/visor.html");
    assert.equal(r.status, 200);
    assert.match(r.headers["content-security-policy"] || "", /frame-src 'self'/,
      "el visor tiene que poder enmarcar el documento");
    assert.match(r.headers["x-frame-options"], /SAMEORIGIN/, "el visor tampoco es enmarqueable desde fuera");
  } finally {
    srv.p.kill();
  }
});

test("visor: el parámetro no se usa para salir de la carpeta", async () => {
  const srv = await arrancar();
  try {
    const r = await get("/../package.json?visor=1");
    assert.equal(r.status, 404, "la ruta se normaliza y no escapa");
  } finally {
    srv.p.kill();
  }
});

/* Comprobación en un navegador real: el documento arranca dentro del sandbox
 * y, al no tener origen compartido, no puede tocar el documento del visor. */
test("visor: el sandbox confina el documento (Chromium)",
  { skip: !process.env.BASE ? "sin servidor (BASE)" : false, timeout: 120000 }, async (t) => {
  if (siPocaRam(t, 400, "Chromium")) return;
  const pw = require("playwright");
  const browser = await pw.chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(process.env.BASE + "visor.html?doc=informe.lwd", { waitUntil: "domcontentloaded", timeout: 60000 });
    const frame = page.frames().find((f) => f !== page.mainFrame());
    assert.ok(frame, "el visor crea un iframe");
    await frame.waitForFunction(() => !!window.document.lwd, null, { timeout: 60000 });
    const dentro = await frame.evaluate(() => {
      let motivo = null;
      try { void window.parent.document; } catch (e) { motivo = e.name; }
      return { mismoPadre: window.parent === window, motivo: motivo };
    });
    assert.equal(dentro.mismoPadre, false, "el iframe queda en origen opaco");
    assert.ok(dentro.motivo, "el documento no puede leer el DOM del visor: " + dentro.motivo);
  } finally {
    await browser.close();
  }
});
