#!/usr/bin/env node
"use strict";
/*
 * Genera examples/src/consultas.json: la demo de la Ola 5 (semántica).
 * Se ejecuta con `npm run gen:consultas`; el JSON se empqueta con
 * `npm run build:examples` como examples/consultas.lwd.
 */
const fs = require("fs");
const path = require("path");

if (["-h", "--ayuda", "--help"].includes(process.argv[2])) {
  console.log("Uso: node tools/gen-consultas.js\n  Regenera examples/src/consultas.json (no admite opciones).");
  process.exit(0);
}

const RAIZ = path.join(__dirname, "..");
const salida = path.join(RAIZ, "examples", "src", "consultas.json");

const ventas = [
  { id: 1, region: "Norte", producto: "Alpha", monto: 100 },
  { id: 2, region: "Sur", producto: "Beta", monto: 200 },
  { id: 3, region: "Norte", producto: "Gamma", monto: 300 },
  { id: 4, region: "Este", producto: "Alpha", monto: 400 },
  { id: 5, region: "Sur", producto: "Alpha", monto: 420 },
  { id: 6, region: "Este", producto: "Beta", monto: 460 },
  { id: 7, region: "Norte", producto: "Beta", monto: 470 },
  { id: 8, region: null, producto: "Alpha", monto: 520 },
  { id: 9, region: "Sur", producto: "Beta", monto: 600 },
  { id: 10, region: "Sur", producto: "Alpha", monto: 700 },
  { id: 11, region: "Norte", producto: "Alpha", monto: 800 },
  { id: 12, region: null, producto: "Gamma", monto: 900 }
];

const body = [
  '<h1>Consultas · operadores y vistas encadenadas</h1>',
  '<p>Demo de la <strong>Ola 5</strong>: operadores de consulta (<code>like</code>, <code>notIn</code>, <code>isNull</code>, <code>isNotNull</code>, <code>ieq</code>, <code>$nor</code>), <code>distinct</code> tras la proyección, agregados <code>countDistinct</code> y <code>median</code>, y vistas encadenadas con linaje.</p>',
  '<h2>Vista encadenada <code>top</code></h2>',
  '<p><code>top</code> se apoya en <code>grandes</code>, que a su vez se apoya en <code>por_region</code>; la fuente final es <code>ventas-2026.csv</code>.</p>',
  '<div id="tabla-top"></div>',
  '<p>Linaje: <span id="linaje">—</span></p>',
  '<h2>Operadores</h2>',
  '<p>',
  '<button id="b-like">like "N%"</button> ',
  '<button id="b-notin">notIn ["Norte"]</button> ',
  '<button id="b-isnull">region isNull</button> ',
  '<button id="b-ieq">ieq "norte"</button> ',
  '<button id="b-nor">$nor [Sur, Gamma]</button> ',
  '<button id="b-distinct">distinct region</button> ',
  '<button id="b-median">median monto</button>',
  '</p>',
  '<p id="resultado">Pulsa un operador.</p>',
  '<script>document.addEventListener("lwd:ready", function () {',
  '  var out = document.getElementById("resultado");',
  '  function pintar(texto) { out.textContent = texto; }',
  '  function ids(filas) { return filas.map(function (r) { return r.id; }); }',
  '  var casos = {',
  '    "b-like": function () { return "like \\"N%\\" → ids " + JSON.stringify(ids(document.lwd.query({ from: "ventas", select: ["id"], where: { region: { like: "N%" } } }).rows)); },',
  '    "b-notin": function () { return "notIn [\\"Norte\\"] → " + document.lwd.query({ from: "ventas", select: ["id"], where: { region: { notIn: ["Norte"] } } }).rows.length + " filas"; },',
  '    "b-isnull": function () { return "region isNull → " + document.lwd.query({ from: "ventas", select: ["id"], where: { region: { isNull: true } } }).rows.length + " filas"; },',
  '    "b-ieq": function () { return "region ieq \\"norte\\" → ids " + JSON.stringify(ids(document.lwd.query({ from: "ventas", select: ["id"], where: { region: { ieq: "norte" } } }).rows)); },',
  '    "b-nor": function () { return "$nor [Sur, Gamma] → " + document.lwd.query({ from: "ventas", select: ["id"], where: { $nor: [{ region: "Sur" }, { producto: "Gamma" }] } }).rows.length + " filas"; },',
  '    "b-distinct": function () { var r = document.lwd.query({ from: "ventas", select: ["region"], distinct: true }).rows; return "distinct region → " + r.length + " valores: " + JSON.stringify(r.map(function (x) { return x.region; })); },',
  '    "b-median": function () { var r = document.lwd.query({ from: "ventas", select: [{ m: { fn: "median", field: "monto" } }] }).rows[0].m; return "median monto → " + r; }',
  '  };',
  '  Object.keys(casos).forEach(function (id) {',
  '    document.getElementById(id).addEventListener("click", function () { pintar(casos[id]()); });',
  '  });',
  '  var lin = document.lwd.viewProvenance("top");',
  '  document.getElementById("linaje").textContent = lin.chain.map(function (c) { return c.view; }).join(" → ") + " · fuente: " + lin.chain[lin.chain.length - 1].source.source;',
  '});</script>'
].join("\n");

const doc = {
  meta: {
    name: "consultas",
    title: "Consultas · operadores y vistas encadenadas · LiveWebDoc",
    description: "Operadores like, notIn, isNull, isNotNull, ieq y $nor; distinct tras la proyección; agregados countDistinct y median; vistas encadenadas con linaje.",
    author: "Equipo de Datos",
    license: "CC-BY-4.0",
    lang: "es",
    policies: {
      retention: "1y",
      redistribution: "CC-BY-4.0",
      ventas: {
        crdt: false,
        required: ["id", "region", "producto", "monto"],
        unique: ["id"]
      }
    }
  },
  schema: {
    collections: {
      ventas: {
        key: "id",
        fields: {
          id: "integer",
          region: "string",
          producto: "string",
          monto: "number"
        }
      }
    }
  },
  data: { ventas: ventas },
  provenance: {
    ventas: {
      source: "ventas-2026.csv",
      query: "SELECT id, region, producto, monto FROM ventas",
      retrievedAt: "2026-12-01T00:00:00Z"
    }
  },
  views: [
    {
      name: "por_region",
      render: "table",
      label: "Ingresos por región",
      definition: {
        from: "ventas",
        select: ["region", { total: { fn: "sum", field: "monto" } }, { n: { fn: "count" } }],
        groupBy: ["region"],
        orderBy: [{ field: "total", dir: "desc" }]
      }
    },
    {
      name: "grandes",
      fromView: "por_region",
      where: { total: { ">": 1000 } }
    },
    {
      name: "top",
      fromView: "grandes",
      select: ["region", "total"],
      orderBy: [{ field: "total", dir: "desc" }],
      limit: 3
    }
  ],
  body: body
};

// La tabla visible es la vista final de la cadena.
doc.views[2].target = "#tabla-top";

fs.writeFileSync(salida, JSON.stringify(doc, null, 2) + "\n", "utf8");
console.log("LiveWebDoc: " + salida + " (" + ventas.length + " ventas, vistas por_region → grandes → top)");
