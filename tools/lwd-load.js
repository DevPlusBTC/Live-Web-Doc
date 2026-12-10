/*!
 * LiveWebDoc — carga un documento .lwd en Node con el runtime de referencia.
 *
 * Es la contraparte de ``python/lwdpy/parser.py``: aplica el mismo parseo que
 * ``src/lwd.js`` (bloques <lwd-*>, payload columnar) pero sin DOM, para poder
 * diferenciar la implementación de referencia contra la segunda implementación
 * en Python (``tools/cross-check.js``) y para validación sin navegador.
 */
"use strict";

const fs = require("fs");
const Core = require("../src/core.js");
const Codec = require("../src/codec.js");

const BLOCK_RE = /<(lwd-schema|lwd-data|lwd-provenance|lwd-agent|lwd-view)([^>]*)>([\s\S]*?)<\/\1>/g;
const META_RE = /<meta\b[^>]*>/gi;
const ATTR_RE = /([a-zA-Z_][\w:-]*)\s*=\s*"([^"]*)"/g;

function attrs(text) {
  const out = {};
  let m;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(text || ""))) out[m[1]] = m[2].replace(/&amp;/g, "&").replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">");
  return out;
}

function readJSON(text, label) {
  const t = (text || "").trim();
  if (!t) return null;
  try { return JSON.parse(t); } catch (e) { throw new Error("LiveWebDoc: JSON inválido en <" + label + ">: " + e.message); }
}

function parseHtml(html) {
  const blocks = {};
  let m;
  BLOCK_RE.lastIndex = 0;
  while ((m = BLOCK_RE.exec(html))) {
    (blocks[m[1]] = blocks[m[1]] || []).push({ attrs: attrs(m[2]), body: m[3] });
  }
  const primero = (tag) => (blocks[tag] && blocks[tag][0]) || null;

  let metaTag = null;
  META_RE.lastIndex = 0;
  while ((m = META_RE.exec(html))) {
    const a = attrs(m[0]);
    if ((a.name || "").toLowerCase() === "livewebdoc") { metaTag = a; break; }
  }

  const schemaBlock = primero("lwd-schema");
  const schema = (schemaBlock ? readJSON(schemaBlock.body, "lwd-schema") : null) || { collections: {} };
  const provBlock = primero("lwd-provenance");
  const provenance = (provBlock ? readJSON(provBlock.body, "lwd-provenance") : null) || {};

  const dataBlock = primero("lwd-data");
  const dataFormat = (dataBlock && dataBlock.attrs.format) || "json";
  const dataEncoding = dataBlock ? dataBlock.attrs.encoding : null;
  let data = null;
  let rawData = null;
  if (dataFormat === "columnar") {
    if (!dataBlock) throw new Error('LiveWebDoc: falta <lwd-data format="columnar">.');
    rawData = dataBlock.body.trim();
  } else {
    data = (dataBlock ? readJSON(dataBlock.body, "lwd-data") : null) || {};
  }

  const agentBlock = primero("lwd-agent");
  const agent = (agentBlock ? readJSON(agentBlock.body, "lwd-agent") : null) || {};

  const meta = {
    name: agent.name || null,
    description: agent.description || null,
    author: agent.author || null,
    license: agent.license || null,
    policies: agent.policies || {},
    interaction: agent.interaction || null,
    dataFormat: dataFormat,
    dataEncoding: dataEncoding,
    agent: agent
  };

  const views = [];
  (blocks["lwd-view"] || []).forEach((vb) => {
    const d = readJSON(vb.body, "lwd-view") || {};
    const name = vb.attrs.name || d.name;
    if (!name) throw new Error("LiveWebDoc: <lwd-view> sin 'name'.");
    views.push({
      name: name,
      description: vb.attrs.description || d.description || "",
      from: d.from || null,
      fromView: d.fromView || null,
      sources: d.sources || null,
      select: d.select || null,
      where: d.where || null,
      groupBy: d.groupBy || null,
      orderBy: d.orderBy || null,
      offset: d.offset || null,
      limit: d.limit || null,
      parameters: d.parameters || [],
      returns: d.returns || null,
      target: vb.attrs.target || d.target || null,
      render: vb.attrs.render || d.render || "table",
      label: vb.attrs.label || d.label || null
    });
  });

  return {
    version: metaTag ? metaTag.content : undefined,
    schema, data, provenance, meta, views,
    dataFormat, dataEncoding, rawData
  };
}

async function loadLwd(file) {
  const html = fs.readFileSync(file, "utf8");
  const parsed = parseHtml(html);
  if (parsed.dataFormat === "columnar") {
    parsed.data = await Codec.unpack(parsed.rawData, { gzip: parsed.dataEncoding === "gzip" });
  }
  const doc = new Core.LiveWebDoc(parsed);
  return { doc, parsed };
}

module.exports = { parseHtml, loadLwd, attrs };
