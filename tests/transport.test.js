/*!
 * Transporte entre máquinas (Ola 3b): bus inyectado, HTTP estático y carpeta
 * compartida. Todo converge por CRDT y sin backend propio.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { LiveWebDoc } = require("../src/core.js");
const T = require("../src/transport.js");

function doc(nombre, nodeId) {
  return new LiveWebDoc({
    meta: { name: nombre },
    schema: { collections: { t: { key: "id", fields: { id: "integer", v: "string" } } } },
    data: { t: [{ id: 1, v: "a" }] },
    policies: { t: { crdt: true } }
  }, { nodeId: nodeId || nombre });
}

/** Bus en memoria compartido: simula un WebSocket/WebRTC entre dos nodos. */
function busCompartido() {
  const suscriptores = [];
  return {
    // Entrega directa, como un WebSocket/EventTarget real.
    send(msg) { suscriptores.slice().forEach((fn) => fn(msg)); },
    subscribe(fn) { suscriptores.push(fn); }
  };
}

test("busHub: dos nodos convergen sin eco infinito", async () => {
  const bus = busCompartido();
  const a = doc("a");
  const b = doc("b");
  const ha = T.busHub(a, { send: bus.send, onMessage: bus.subscribe });
  const hb = T.busHub(b, { send: bus.send, onMessage: bus.subscribe });

  // el anuncio inicial de A hace que B conteste con su estado (entrega directa)
  assert.deepEqual(a.collection("t").map((r) => r.id), [1], "A no recibió a B");

  b.insert("t", { id: 2, v: "b2" });
  bus.send({ kind: "lwd", tipo: "state", nodeId: b.nodeId, state: b.snapshot() });
  assert.ok(a.collection("t").some((r) => r.id === 2), "la fila de B no llegó a A");
  assert.ok(b.collection("t").some((r) => r.id === 1), "B conserva lo suyo");

  // un tercer volcado no duplica nada (idempotente)
  const n = a.collection("t").length;
  bus.send({ kind: "lwd", tipo: "state", nodeId: b.nodeId, state: b.snapshot() });
  assert.equal(a.collection("t").length, n, "el bus duplicó filas");

  // Anti-eco: tras convergar, los envíos se estabilizan (si no, el `debounce`
  // posterior a cada fusión remota dispara un bucle A→B→A…).
  await new Promise((r) => setTimeout(r, 250));
  const estables = ha.envios + hb.envios;
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(ha.envios + hb.envios, estables, "eco: los envíos no se estabilizaron");
  ha.stop();
  hb.stop();
});

test("busHub: exigen send y manejador", () => {
  const a = doc("a");
  assert.throws(() => T.busHub(a, {}), /send/);
  assert.throws(() => T.busHub(a, { send() {} }), /onMessage|subscribe/);
});

test("fileHub: dos procesos en una carpeta compartida convergen", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lwd-share-"));
  const a = doc("a");
  const b = doc("b");
  const ha = T.fileHub(a, { dir, peers: ["b"], interval: 40 });
  const hb = T.fileHub(b, { dir, peers: ["a"], interval: 40 });
  assert.equal(ha.soportado, true);

  // cada uno escribe su estado; el otro lo lee en el primer barrido
  b.insert("t", { id: 2, v: "b2" });
  return new Promise((res) => setTimeout(res, 200)).then(() => {
    assert.equal(ha.lecturas >= 1, true, "A no leyó a B");
    assert.ok(a.collection("t").some((r) => r.id === 2), "la fila de B no llegó a A por carpeta");
    assert.equal(fs.existsSync(path.join(dir, "lwd-a.lwd.json")), true, "A no escribió su estado");

    ha.stop();
    hb.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

test("fileHub: los envíos se estabilizan tras converger (sin eco)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lwd-eco-"));
  const a = doc("a");
  const b = doc("b");
  const ha = T.fileHub(a, { dir, peers: ["b"], interval: 40 });
  const hb = T.fileHub(b, { dir, peers: ["a"], interval: 40 });
  b.insert("t", { id: 2, v: "b2" });
  await new Promise((r) => setTimeout(r, 250));
  const trasConverger = ha.envios + hb.envios;
  await new Promise((r) => setTimeout(r, 900));
  const despues = ha.envios + hb.envios;
  assert.ok(a.collection("t").some((r) => r.id === 2), "no convergió");
  assert.equal(despues, trasConverger, "los envíos no se estabilizaron: " + trasConverger + " -> " + despues);
  ha.stop();
  hb.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("fileHub: sin 'dir' lanza; sin Node degrada", () => {
  assert.throws(() => T.fileHub(doc("a"), { peers: ["b"] }), /dir/);
});

test("httpHub: lee estados estáticos y publica con el publicador inyectado", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lwd-http-"));
  const base = "https://cdn.ejemplo.test";
  // El "almacén" es un objeto: el publicador escribe, el lector lee.
  const almacen = {};
  const a = doc("a");
  const b = doc("b");

  const publicaB = (state) => {
    const txt = JSON.stringify(state);
    fs.writeFileSync(path.join(dir, "b.lwd.json"), txt);
    almacen["b"] = txt;
    return Promise.resolve();
  };

  const fetchA = (url) => {
    const fichero = url.slice(url.lastIndexOf("/") + 1).replace(".lwd.json", "");
    const id = fichero.replace(/^lwd-/, "");
    if (!almacen[id]) return Promise.resolve({ ok: false, status: 404 });
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(JSON.parse(almacen[id])) });
  };

  const hb = T.httpHub(b, { baseURL: base, peers: ["a"], publish: publicaB, interval: 60 });
  const ha = T.httpHub(a, { baseURL: base, peers: ["b"], publish: (s) => { almacen.a = JSON.stringify(s); return Promise.resolve(); }, interval: 60, fetch: fetchA });

  // B publica; A lo lee
  await new Promise((r) => setTimeout(r, 150));
  assert.ok(almacen.a, "A no publicó");
  assert.ok(almacen.b, "B no publicó");
  assert.ok(a.collection("t").length >= 1, "A no tiene filas");

  b.insert("t", { id: 9, v: "b9" });
  publicaB(b.snapshot());
  await new Promise((r) => setTimeout(r, 150));
  assert.ok(a.collection("t").some((r) => r.id === 9), "la fila de B no llegó por HTTP");

  assert.equal(ha.publicable, true);
  assert.equal(hb.publicable, true);
  assert.ok(ha.lecturas >= 1, "sin lecturas contabilizadas");

  ha.stop();
  hb.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("httpHub: es de sólo lectura si no hay publicador, y exige baseURL y peers", async () => {
  const a = doc("a");
  assert.throws(() => T.httpHub(a, { peers: ["b"] }), /baseURL/);
  assert.throws(() => T.httpHub(a, { baseURL: "https://x.test" }), /peers/);
  const h = T.httpHub(a, {
    baseURL: "https://x.test",
    peers: ["b"],
    fetch: () => Promise.resolve({ ok: false, status: 404 })
  });
  assert.equal(h.publicable, false, "sin publicador no debería ser publicable");
  assert.equal(h.soportado, true);
  h.stop();
  await new Promise((r) => setTimeout(r, 50));
});

test("httpHub: los errores de red quedan aislados y registrados", async () => {
  const a = doc("a");
  const h = T.httpHub(a, {
    baseURL: "https://x.test",
    peers: ["b"],
    interval: 40,
    fetch: () => Promise.reject(new Error("red caída"))
  });
  await new Promise((r) => setTimeout(r, 120));
  assert.match(String(h.error), /red caída/);
  assert.equal(a.collection("t").length, 1, "el fallo de red alteró los datos");
  h.stop();
});

test("normalizarPeers: descarta el propio nodeId y acepta objetos", () => {
  const a = doc("a");
  assert.deepEqual(T.normalizarPeers(["a", "b", { nodeId: "c" }, null, "b"], a), ["b", "c"]);
});

test("busHub: dos nodos que arrancan a la vez convergen sin escrituras", async () => {
  // Regresión de la auditoría adversarial: el veto `aplicandoRemoto` dejaba al
  // primer nodo en saludar sin conocer el estado del segundo.
  const bus = busCompartido();
  const a = doc("a");
  const b = doc("b");
  const ha = T.busHub(a, { send: (m) => bus.send(m), onMessage: (fn) => bus.subscribe(fn) });
  const hb = T.busHub(b, { send: (m) => bus.send(m), onMessage: (fn) => bus.subscribe(fn) });
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(a.collection("t").map((r) => r.id).sort(), [1], "A conserva su fila");
  assert.deepEqual(b.collection("t").map((r) => r.id).sort(), [1], "B conserva su fila");
  // Convergen cuando ambos escriben antes de conectar: A debe recibir la fila de B.
  const c = doc("c");
  const d = doc("d");
  const h1 = T.busHub(c, { send: (m) => bus.send(m), onMessage: (fn) => bus.subscribe(fn) });
  const h2 = T.busHub(d, { send: (m) => bus.send(m), onMessage: (fn) => bus.subscribe(fn) });
  c.insert("t", { id: 2, v: "c" });
  d.insert("t", { id: 3, v: "d" });
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(c.collection("t").map((r) => r.id).sort(), [1, 2, 3], "C converge: " + JSON.stringify(c.collection("t").map((r) => r.id)));
  assert.deepEqual(d.collection("t").map((r) => r.id).sort(), [1, 2, 3], "D converge: " + JSON.stringify(d.collection("t").map((r) => r.id)));
  // Anti-eco: los envíos quedan acotados.
  assert.ok(h1.envios <= 6 && h2.envios <= 6, "envíos acotados: " + h1.envios + "/" + h2.envios);
  ha.stop(); hb.stop(); h1.stop(); h2.stop();
});

/* --- Cifrado extremo a extremo (A1) --- */

test("cifrado: ida y vuelta con la misma clave", async () => {
  const clave = await T.derivarClave("frase compartida", "demo");
  const mensaje = { kind: "lwd", nodeId: "a", state: { data: { t: [{ id: 1 }] } } };
  const sobre = await T.cifrar(clave, mensaje);
  assert.equal(typeof sobre, "string", "el sobre es base64");
  assert.ok(!sobre.includes("nodeId"), "el sobre no revela el contenido");
  assert.deepEqual(await T.descifrar(clave, sobre), mensaje, "redondo");
});

test("cifrado: un sobre alterado no se autentica", async () => {
  const clave = await T.derivarClave("frase compartida", "demo");
  const sobre = await T.cifrar(clave, { a: 1 });
  const alterado = sobre.slice(0, -4) + (sobre.slice(-4) === "AAAA" ? "BBBB" : "AAAA");
  await assert.rejects(() => T.descifrar(clave, alterado), "la alteración debe fallar");
});

test("cifrado: una clave distinta no descifra", async () => {
  const a = await T.derivarClave("frase una", "demo");
  const b = await T.derivarClave("frase dos", "demo");
  const sobre = await T.cifrar(a, { a: 1 });
  await assert.rejects(() => T.descifrar(b, sobre), "clave distinta");
});

test("cifrado: sobre truncado lanza de forma explícita", async () => {
  const clave = await T.derivarClave("frase-secreta", "demo");
  await assert.rejects(() => T.descifrar(clave, "AAAA"), "truncado");
});

test("cifrado: cifrarEnvio/cifrarRecepcion enchufables en un bus", async () => {
  const clave = await T.derivarClave("frase-secreta", "demo");
  let sobreEnElBus = null;
  let manejador = null;
  const enviar = T.cifrarEnvio(clave, (s) => { sobreEnElBus = s; });
  const registrar = T.cifrarRecepcion(clave, (fn) => { manejador = fn; });
  const visto = [];
  registrar((m) => visto.push(m));
  await enviar({ hola: 1 });
  assert.ok(sobreEnElBus && !sobreEnElBus.includes("hola"), "viaja cifrado");
  manejador(sobreEnElBus);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(visto, [{ hola: 1 }], "se descifra al llegar");
  // Un sobre corrupto se descarta sin romper el bus.
  manejador("AAAA");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(visto.length, 1, "el sobre corrupto se descarta");
});

test("cifrado: dos nodos con clave convergen por el bus cifrado", async () => {
  const clave = await T.derivarClave("frase-secreta", "demo");
  const suscriptores = [];
  const bus = {
    send: (sobre) => { suscriptores.forEach((fn) => fn(sobre)); },
    onMessage: (fn) => { suscriptores.push(fn); }
  };
  const a = doc("a", "a");
  const b = doc("b", "b");
  const ha = T.busHub(a, {
    send: T.cifrarEnvio(clave, bus.send),
    onMessage: T.cifrarRecepcion(clave, bus.onMessage)
  });
  const hb = T.busHub(b, {
    send: T.cifrarEnvio(clave, bus.send),
    onMessage: T.cifrarRecepcion(clave, bus.onMessage)
  });
  a.insert("t", { id: 2, v: "b" });
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(b.collection("t").map((r) => r.id).sort(), [1, 2], "B recibe el estado cifrado");
  ha.stop(); hb.stop();
});

test("cifrado: política de frase, sal e iteraciones", async () => {
  await assert.rejects(() => T.derivarClave("", "demo"), /vacía/);
  await assert.rejects(() => T.derivarClave("corta", "demo"), /demasiado corta/);
  await assert.rejects(() => T.derivarClave("frase-secreta", ""), /sal/);
  await assert.rejects(() => T.derivarClave("frase-secreta", "demo", 100), /iteraciones/);
  await assert.rejects(() => T.derivarClave("frase-secreta", "demo", 99999999), /iteraciones/);
  const clave = await T.derivarClave("frase-secreta", "demo");
  assert.ok(clave, "los parámetros válidos derivan clave");
});

test("cifrado: la sal es obligatoria (AUD-011)", async () => {
  // Sin sal por defecto: una sal fija y pública no añade secreto al KDF.
  await assert.rejects(() => T.derivarClave("frase-secreta"), /sal/);
  await assert.rejects(() => T.derivarClave("frase-secreta", null), /sal/);
  // Dos sales dan claves distintas (la sal es lo que impide tablas arcoíris).
  const a = await T.cifrar(await T.derivarClave("frase-secreta", "sal-a"), { x: 1 });
  const b = await T.cifrar(await T.derivarClave("frase-secreta", "sal-b"), { x: 1 });
  assert.notEqual(a, b, "la sal cambia el sobre");
});

test("cifrado: el emisor se toma del nodeId y se verifica (AUD-011)", async () => {
  const clave = await T.derivarClave("frase-secreta", "demo");
  let sobre = null;
  await T.cifrarEnvio(clave, (s) => { sobre = s; }, { nodeId: "nodo-a", sesion: "s1" })({ hola: 1 });
  const meta = JSON.parse(sobre);
  assert.equal(meta.emisor, "nodo-a", "sin emisor declarado se usa el nodeId");

  // El receptor con el mismo nodeId lo acepta; con otro, lo descarta.
  const vistosA = [], vistosB = [];
  let mA = null, mB = null;
  T.cifrarRecepcion(clave, (fn) => { mA = fn; }, { nodeId: "nodo-a", sesion: "s1" })((m) => vistosA.push(m));
  T.cifrarRecepcion(clave, (fn) => { mB = fn; }, { nodeId: "nodo-b", sesion: "s1" })((m) => vistosB.push(m));
  mA(sobre); mB(sobre);
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(vistosA, [{ hola: 1 }], "el nodeId coincide");
  assert.deepEqual(vistosB, [], "un emisor ajeno al nodeId se descarta");
});

test("cifrado: salAleatoria distinta en cada llamada", () => {
  const a = T.salAleatoria(), b = T.salAleatoria();
  assert.notEqual(a, b, "las sales no se repiten");
  assert.ok(a.length >= 16 && b.length >= 16, "16 bytes en base64");
});

test("cifrado: el AAD vincula los metadatos al ciphertext", async () => {
  const clave = await T.derivarClave("frase-secreta", "demo");
  const sobre = await T.cifrar(clave, { a: 1 }, "metadatos");
  assert.deepEqual(await T.descifrar(clave, sobre, "metadatos"), { a: 1 });
  await assert.rejects(() => T.descifrar(clave, sobre, "otros"), "un AAD distinto no verifica");
});

test("cifrado: el sobre anti-replay descarta repetidos", async () => {
  const clave = await T.derivarClave("frase-secreta", "demo");
  const enviados = [];
  const enviar = T.cifrarEnvio(clave, (s) => enviados.push(s), { emisor: "a", sesion: "s1" });
  await enviar({ n: 1 });
  await enviar({ n: 2 });
  await enviar({ n: 3 });
  const vistos = [];
  let manejador = null;
  T.cifrarRecepcion(clave, (fn) => { manejador = fn; }, { sesion: "s1" })((m) => vistos.push(m));
  manejador(enviados[2]);
  manejador(enviados[0]);   // fuera de orden, dentro de la ventana
  manejador(enviados[2]);   // repetido: debe descartarse
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(vistos, [{ n: 3 }, { n: 1 }], "replay descartado: " + JSON.stringify(vistos));
});

test("cifrado: un sobre de otra sesión se descarta", async () => {
  const clave = await T.derivarClave("frase-secreta", "demo");
  let sobre = null;
  await T.cifrarEnvio(clave, (s) => { sobre = s; }, { emisor: "a", sesion: "s1" })({ hola: 1 });
  const vistos = [];
  let manejador = null;
  T.cifrarRecepcion(clave, (fn) => { manejador = fn; }, { sesion: "s2" })((m) => vistos.push(m));
  manejador(sobre);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(vistos, [], "la sesión no coincide");
});

test("cifrado: un emisor alterado no verifica el AAD", async () => {
  const clave = await T.derivarClave("frase-secreta", "demo");
  let sobre = null;
  await T.cifrarEnvio(clave, (s) => { sobre = s; }, { emisor: "a", sesion: "s1" })({ hola: 1 });
  const meta = JSON.parse(sobre);
  meta.emisor = "b";
  const vistos = [];
  let manejador = null;
  T.cifrarRecepcion(clave, (fn) => { manejador = fn; }, { sesion: "s1" })((m) => vistos.push(m));
  manejador(JSON.stringify(meta));
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(vistos, [], "el AAD no coincide");
});

test("cifrado: un sobre sin emisor no pasa cuando el receptor declara nodeId (AUD-012 H5)", async () => {
  // Antes la comprobación era `meta.emisor && meta.emisor !== nodeId`: con el
  // emisor ausente, el sobre pasaba. Si el receptor declara nodeId, exigirlo
  // es lo que da sentido a la comprobación.
  const clave = await T.derivarClave("frase-secreta", "demo");
  const vistos = [];
  let manejador = null;
  T.cifrarRecepcion(clave, (fn) => { manejador = fn; }, { nodeId: "nodo-a", sesion: "s1" })((m) => vistos.push(m));
  manejador(JSON.stringify({ v: 1, n: 0, emisor: null, sesion: "s1", datos: "x" }));
  manejador(JSON.stringify({ v: 1, n: 1, sesion: "s1", datos: "x" }));
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(vistos, [], "un emisor ausente no autentica a nadie");
});

test("cifrado: números de mensaje no enteros, negativos o inseguros se descartan (AUD-012 H5)", async () => {
  const clave = await T.derivarClave("frase-secreta", "demo");
  const vistos = [];
  let manejador = null;
  T.cifrarRecepcion(clave, (fn) => { manejador = fn; }, { sesion: "s1" })((m) => vistos.push(m));
  for (const n of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 2, "3", null]) {
    manejador(JSON.stringify({ v: 1, n, sesion: "s1", datos: "x" }));
  }
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(vistos, [], "sólo enteros no negativos y exactos");
});

test("cifrado: un ciphertext inválido no envenena la ventana anti-replay (AUD-013 H9)", async () => {
  // Antes el número se registraba antes de descifrar: un sobre inválido con `n`
  // alto movía `maxN` y dejaba fuera de ventana a los mensajes legítimos que
  // llegaran después. El estado anti-replay sólo puede cambiar al autenticar.
  const clave = await T.derivarClave("frase-secreta", "demo");
  const vistos = [];
  let manejador = null;
  T.cifrarRecepcion(clave, (fn) => { manejador = fn; }, { sesion: "s1", ventana: 1000 })((m) => vistos.push(m));
  // Sobre auténtico en n=0.
  let bueno = null;
  await T.cifrarEnvio(clave, (s) => { bueno = s; }, { emisor: "a", sesion: "s1" })({ hola: 1 });
  manejador(bueno);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(vistos, [{ hola: 1 }], "el sobre válido se entrega");

  // Un ciphertext inválido con n=999: no debe tocar el estado.
  manejador(JSON.stringify({ v: 1, n: 999, sesion: "s1", datos: "AAECAw==" }));
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(vistos, [{ hola: 1 }], "el inválido no se entrega");

  // Un sobre legítimo con n=1 (muy por debajo del 999 supuesto) sigue entrando.
  let siguiente = null;
  await T.cifrarEnvio(clave, (s) => { siguiente = s; }, { emisor: "a", sesion: "s1", contador: 1 })({ hola: 2 });
  manejador(siguiente);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(vistos, [{ hola: 1 }, { hola: 2 }], "la ventana no fue envenenada");
});

test("cifrado: dos repetidos concurrentes del mismo n sólo se entregan una vez (AUD-013 H9)", async () => {
  const clave = await T.derivarClave("frase-secreta", "demo");
  let sobre = null;
  await T.cifrarEnvio(clave, (s) => { sobre = s; }, { emisor: "a", sesion: "s1" })({ hola: 1 });
  const vistos = [];
  let manejador = null;
  T.cifrarRecepcion(clave, (fn) => { manejador = fn; }, { sesion: "s1" })((m) => vistos.push(m));
  manejador(sobre);
  manejador(sobre);
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(vistos, [{ hola: 1 }], "la reserva impide el duplicado concurrente");
});
