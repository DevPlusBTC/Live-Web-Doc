"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { LiveWebDoc } = require("../src/core.js");

function doc() {
  return new LiveWebDoc({
    schema: { collections: { ventas: { key: "id", fields: { id: "number", monto: "number" } } } },
    data: { ventas: [{ id: 1, monto: 100 }, { id: 2, monto: 200 }] },
    provenance: { ventas: { source: "ventas.csv", retrievedAt: "2026-12-01T00:00:00Z" } },
    meta: {
      name: "informe-ventas",
      description: "Informe trimestral de ventas",
      agent: { name: "informe-ventas", author: "Equipo Datos", license: "CC-BY-4.0" },
      policies: { retention: "1y", redistribution: "CC-BY-4.0", anonymize: false, expires: null },
      interaction: {
        queryable: true,
        cite: "Equipo Datos (2026). Informe trimestral de ventas. LiveWebDoc.",
        avoid: ["No proyectes tendencias que no estén en los datos.", "No identifiques personas."]
      }
    },
    views: [
      { name: "porRegion", description: "Ventas agregadas por región", from: "ventas", parameters: [], returns: "tabla" }
    ]
  });
}

test("el contrato de agente describe el documento", () => {
  const c = doc().agentContract();
  assert.equal(c.format, "livewebdoc");
  assert.equal(c.version, "0.2");
  assert.equal(c.name, "informe-ventas");
  assert.equal(c.author, "Equipo Datos");
  assert.equal(c.license, "CC-BY-4.0");
  assert.equal(c.collections.length, 1);
  assert.equal(c.collections[0].name, "ventas");
  assert.equal(c.collections[0].count, 2);
  assert.equal(c.collections[0].provenance.source, "ventas.csv");
  assert.equal(c.views.length, 1);
  assert.equal(c.views[0].name, "porRegion");
  assert.equal(c.views[0].from, "ventas");
});

test("el contrato incluye políticas y guía de interacción", () => {
  const c = doc().agentContract();
  assert.deepEqual(c.policies, { retention: "1y", redistribution: "CC-BY-4.0", anonymize: false, expires: null });
  assert.equal(c.interaction.queryable, true);
  assert.ok(c.interaction.cite.length > 0);
  assert.ok(Array.isArray(c.interaction.avoid));
});

test("el contrato NO vuelca los datos (solo descripciones y esquema)", () => {
  const c = doc().agentContract();
  const text = JSON.stringify(c);
  assert.ok(!text.includes("100"), "el contrato no debe incluir valores de datos");
  assert.ok(!text.includes("200"), "el contrato no debe incluir valores de datos");
  assert.ok(!text.includes('"data"'), "el contrato no debe incluir el bloque de datos");
  assert.ok(!text.includes('"rows"'), "el contrato no debe incluir filas");
  // sí describe el esquema
  assert.ok(text.includes('"fields"'));
});

test("contrato: huella determinista e independiente de generatedAt", () => {
  const a = LiveWebDoc.fromJSON({ meta: { name: "x" }, schema: { collections: { t: { key: "id", fields: { id: "integer" } } } }, data: { t: [] }, provenance: {}, views: [] });
  const b = LiveWebDoc.fromJSON({ meta: { name: "x" }, schema: { collections: { t: { key: "id", fields: { id: "integer" } } } }, data: { t: [] }, provenance: {}, views: [] });
  assert.deepEqual(a.contractHash(), b.contractHash(), "mismos metadatos → misma huella");
  const antes = a.contractHash();
  a.schema.collections.t.fields.nuevo = "string";
  assert.notDeepEqual(a.contractHash(), antes, "cambiar el esquema cambia la huella");
});

test("contrato: fingerprint asíncrono (sha-256 si hay crypto.subtle)", async () => {
  const doc = LiveWebDoc.fromJSON({ meta: { name: "y" }, schema: { collections: {} }, data: {}, provenance: {}, views: [] });
  const f = await doc.contractFingerprint();
  assert.ok(f.hex.length === 64 || f.hex.length === 16, "longitud de huella inesperada");
  assert.ok(["sha-256", "fnv1a64"].includes(f.algorithm));
});
