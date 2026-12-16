const fs = require("fs");

if (["-h", "--ayuda", "--help"].includes(process.argv[2])) {
  console.log("Uso: node tools/gen-agente.js\n  Regenera examples/src/agente.json (no admite opciones).");
  process.exit(0);
}

const script = [
  '  var c = null;',
  '  function pintaContrato() {',
  '    if (!c) return;',
  '    var el = document.getElementById("contrato");',
  '    el.textContent = "";',
  '    var lineas = [',
  '      ["Documento", c.name],',
  '      ["Descripcion", c.description],',
  '      ["Autor", c.author || "—"],',
  '      ["Licencia", c.license || "—"],',
  '      ["Colecciones", c.collections.map(function (x) { return x.name + " (" + x.count + " filas)"; }).join(", ")],',
  '      ["Vistas", c.views.map(function (x) { return x.name; }).join(", ")],',
  '      ["Politicas", Object.keys(c.policies).join(", ") || "—"],',
  '      ["Interaccion", c.interaction.queryable ? "consultable" : "solo lectura"]',
  '    ];',
  '    lineas.forEach(function (par) {',
  '      var dt = document.createElement("dt"); dt.textContent = par[0];',
  '      var dd = document.createElement("dd"); dd.textContent = par[1];',
  '      el.appendChild(dt); el.appendChild(dd);',
  '    });',
  '  }',
  '  function pregunta(q) {',
  '    var t = q.toLowerCase();',
  '    var filas = document.lwd.collection("ventas");',
  '    if (t.indexOf("norte") >= 0 || t.indexOf("sur") >= 0) {',
  '      var region = t.indexOf("norte") >= 0 ? "Norte" : "Sur";',
  '      var r = filas.filter(function (f) { return f.region === region; })',
  '        .reduce(function (a, f) { return a + f.monto; }, 0);',
  '      return { texto: "Ingresos en " + region + ": " + r + ".", vista: "por_region", procedencia: document.lwd.provenanceFor("ventas") };',
  '    }',
  '    if (t.indexOf("producto") >= 0) {',
  '      return { texto: "Usa la vista por_producto: ingresos por producto.", vista: "por_producto", procedencia: document.lwd.provenanceFor("ventas") };',
  '    }',
  '    if (t.indexOf("total") >= 0 || t.indexOf("ingresos") >= 0) {',
  '      var suma = filas.reduce(function (a, f) { return a + f.monto; }, 0);',
  '      return { texto: "Ingresos totales: " + suma + " en " + filas.length + " ventas.", vista: null, procedencia: document.lwd.provenanceFor("ventas") };',
  '    }',
  '    return { texto: "Pregunta por ingresos totales, por region (Norte/Sur) o por producto.", vista: null, procedencia: null };',
  '  }',
  '  document.addEventListener("lwd:ready", function () {',
  '    c = document.lwd.agentContract();',
  '    pintaContrato();',
  '    var out = document.getElementById("respuesta"), prov = document.getElementById("procedencia");',
  '    document.getElementById("preguntar").addEventListener("click", function () {',
  '      var r = pregunta(document.getElementById("q").value);',
  '      out.textContent = r.texto;',
  '      prov.textContent = r.procedencia ? ("Fuente: " + (r.procedencia.source || "?") + " · " + (r.procedencia.query || "")) : "";',
  '    });',
  '    document.getElementById("h1").addEventListener("click", function () {',
  '      var f = document.lwd.contractHash();',
  '      document.getElementById("huella").textContent = "contractHash " + f.algorithm + " " + f.hex;',
  '    });',
  '    document.getElementById("h2").addEventListener("click", function () {',
  '      document.lwd.contractFingerprint().then(function (f) { document.getElementById("huella").textContent = "huella " + f.algorithm + " " + f.hex.slice(0, 32) + "…"; });',
  '    });',
  '    document.getElementById("huella").textContent = "contractHash " + document.lwd.contractHash().hex;',
  '  });'
].join("\n");

const body = [
  '<a class="lwd-skip" href="#contenido">Saltar al contenido</a>',
  '<main id="contenido" tabindex="-1">',
  '<h1>Agente · contrato y consulta</h1>',
  '<p>Este documento expone un <strong>contrato de agente</strong> declarativo: qué datos tiene, qué vistas, qué políticas y cómo citar. Un agente lee el contrato antes de los datos y respeta <code>interaction.avoid</code>.</p>',
  '<p>La skill de referencia está en <code>docs/agent-skill.md</code>; el verificador, en <code>tools/agent-check.js</code>.</p>',
  '<dl id="contrato" class="lwd-json"></dl>',
  '<h2>Consultar</h2>',
  '<p><label for="q">Pregunta</label> <input id="q" type="text" value="ingresos en Norte" size="40"> <button id="preguntar">Preguntar</button></p>',
  '<p role="status" id="respuesta">—</p>',
  '<p id="procedencia" class="lwd-provenance"></p>',
  '<h2>Integridad del contrato</h2>',
  '<p><button id="h1">contractHash</button> <button id="h2">contractFingerprint (SHA-256)</button></p>',
  '<p id="huella" class="lwd-provenance">—</p>',
  '<div id="tabla-region"></div>',
  '<div id="tabla-producto"></div>',
  '<script>' + script + '</script>',
  '</main>'
].join("\n");

const doc = {
  meta: {
    name: "agente",
    title: "Agente — contrato y consulta · LiveWebDoc",
    description: "Contrato de agente declarativo: colecciones, vistas, políticas e interacción, con un consultador y verificación de integridad.",
    author: "Equipo de Datos",
    license: "CC-BY-4.0",
    lang: "es",
    policies: {
      retention: "1y",
      redistribution: "CC-BY-4.0",
      ventas: { crdt: false, required: ["id", "fecha", "region", "producto", "units", "monto"], unique: ["id"] }
    },
    interaction: {
      queryable: true,
      cite: "Equipo de Datos (2026). Ventas 2026. LiveWebDoc.",
      avoid: [
        "No proyectes tendencias que no estén en los datos.",
        "No identifiques personas.",
        "No mezcles con fuentes externas sin declararlo."
      ]
    }
  },
  schema: {
    collections: {
      ventas: {
        key: "id",
        fields: { id: "integer", fecha: "date", region: "string", producto: "string", units: "integer", monto: "number" }
      }
    }
  },
  data: {
    ventas: [
      { id: 1, fecha: "2026-01-05", region: "Norte", producto: "Alpha", units: 4, monto: 480 },
      { id: 2, fecha: "2026-01-12", region: "Sur", producto: "Beta", units: 3, monto: 270 },
      { id: 3, fecha: "2026-02-03", region: "Norte", producto: "Gamma", units: 5, monto: 750 },
      { id: 4, fecha: "2026-02-18", region: "Centro", producto: "Alpha", units: 2, monto: 240 },
      { id: 5, fecha: "2026-03-02", region: "Sur", producto: "Gamma", units: 6, monto: 900 },
      { id: 6, fecha: "2026-03-21", region: "Centro", producto: "Beta", units: 7, monto: 630 }
    ]
  },
  provenance: {
    ventas: {
      source: "ventas-2026.csv",
      query: "SELECT fecha, region, producto, units, monto FROM ventas",
      retrievedAt: "2026-12-01T09:00:00Z",
      transform: "Sin transformación."
    }
  },
  views: [
    {
      name: "por_region",
      target: "#tabla-region",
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
      name: "por_producto",
      target: "#tabla-producto",
      render: "table",
      label: "Ingresos por producto",
      definition: {
        from: "ventas",
        select: ["producto", { total: { fn: "sum", field: "monto" } }],
        groupBy: ["producto"],
        orderBy: [{ field: "total", dir: "desc" }]
      }
    }
  ],
  body: body
};

fs.writeFileSync("examples/src/agente.json", JSON.stringify(doc, null, 2) + "\n");
console.log("agente.json escrito");
