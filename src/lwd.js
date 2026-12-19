/*!
 * LiveWebDoc v0.2 — runtime del navegador.
 * Script autónomo: requiere que window.LiveWebDocCore esté cargado antes (src/core.js).
 *
 * Procesa los elementos <lwd-schema>, <lwd-data>, <lwd-provenance>, <lwd-agent> y
 * <lwd-view> del documento, crea el documento vivo y re-renderiza las vistas de
 * forma reactiva cuando cambian los datos.
 */
(function () {
  "use strict";

  var Core = window.LiveWebDocCore;
  if (!Core) {
    console.error("LiveWebDoc: falta src/core.js (LiveWebDocCore).");
    return;
  }
  var LiveWebDoc = Core.LiveWebDoc;

  /* ---------------- Custom elements ---------------- */

  function makeElement(name) {
    if (!customElements.get(name)) {
      customElements.define(name, class extends HTMLElement {});
    }
  }
  ["lwd-schema", "lwd-data", "lwd-provenance", "lwd-agent", "lwd-view"].forEach(makeElement);

  /* ---------------- Utilidades DOM ---------------- */

  function readJSON(el, label) {
    if (!el) return null;
    var text = (el.textContent || "").trim();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new Error("LiveWebDoc: JSON inválido en <" + label + ">: " + e.message);
    }
  }

  function clear(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function el(tag, attrs, text) {
    var node = document.createElement(tag);
    if (attrs) for (var k in attrs) if (attrs[k] != null) node.setAttribute(k, attrs[k]);
    if (text != null) node.textContent = text;
    return node;
  }

  /* ---------------- Render de vistas ---------------- */

  /* Accesibilidad: la vista se nombra y se anuncia como región (landmark) y
   * el contenido usa semántica nativa — caption, scope, live region — en vez
   * de atributos decorativos. No se sobrescribe un `role` que el autor fijó. */
  function anunciar(container, def) {
    if (!container) return;
    var nombre = def.label || def.description || def.name;
    if (nombre == null) return;
    if (!container.getAttribute("role")) container.setAttribute("role", "region");
    if (!container.getAttribute("aria-label")) container.setAttribute("aria-label", String(nombre));
  }

  function renderInto(container, def, result) {
    if (!container) return;
    clear(container);
    anunciar(container, def);
    var kind = def.render || "table";
    var rows = result.rows || [];
    var columns = result.columns || (rows[0] ? Object.keys(rows[0]) : []);
    var nombre = def.label || def.description || def.name || "";

    if (kind === "table") {
      var table = el("table", { class: "lwd-table" });
      if (nombre) table.appendChild(el("caption", { class: "lwd-visually-hidden" }, String(nombre)));
      var thead = el("thead");
      var htr = el("tr");
      columns.forEach(function (c) { htr.appendChild(el("th", { scope: "col" }, String(c))); });
      thead.appendChild(htr);
      table.appendChild(thead);
      var tbody = el("tbody");
      rows.forEach(function (row) {
        var tr = el("tr");
        columns.forEach(function (c) {
          var v = row[c];
          tr.appendChild(el("td", null, v == null ? "" : String(v)));
        });
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      container.appendChild(table);
      return;
    }

    if (kind === "list") {
      var ul = el("ul", nombre ? { class: "lwd-list", "aria-label": String(nombre) } : { class: "lwd-list" });
      rows.forEach(function (row) {
        var li = el("li");
        columns.forEach(function (c, i) {
          if (i) li.appendChild(el("span", { class: "lwd-sep" }, " · "));
          li.appendChild(el("strong", null, String(row[c])));
        });
        ul.appendChild(li);
      });
      container.appendChild(ul);
      return;
    }

    if (kind === "kpi") {
      var first = rows[0] || {};
      var caja = { class: "lwd-kpi" };
      if (nombre) { caja.role = "group"; caja["aria-label"] = String(nombre); }
      var box = el("div", caja);
      var label = el("div", { class: "lwd-kpi-label" }, nombre);
      // El valor cambia de forma reactiva: se anuncia como región viva.
      var value = el("div", { class: "lwd-kpi-value", "aria-live": "polite", "aria-atomic": "true" },
        columns.length ? String(first[columns[columns.length - 1]]) : "—");
      box.appendChild(label);
      box.appendChild(value);
      container.appendChild(box);
      return;
    }

    // texto plano (JSON): bloque desplazable y enfocable por teclado.
    container.appendChild(el("pre", { class: "lwd-json", tabindex: "0", "aria-label": nombre || "Datos en JSON" },
      JSON.stringify(result.rows, null, 2)));
  }

  /* ---------------- Inicialización ---------------- */

  function parseDocument() {
    var schemaEl = document.querySelector("lwd-schema");
    var dataEl = document.querySelector("lwd-data");
    var provEl = document.querySelector("lwd-provenance");
    var agentEl = document.querySelector("lwd-agent");

    var schema = readJSON(schemaEl, "lwd-schema") || { collections: {} };
    var provenance = readJSON(provEl, "lwd-provenance") || {};

    // <lwd-data> puede ser JSON (por defecto) o la forma columnar comprimida.
    var dataFormat = (dataEl && dataEl.getAttribute("format")) || "json";
    var dataEncoding = (dataEl && dataEl.getAttribute("encoding")) || null;
    var data = null;
    var rawData = null;
    if (dataFormat === "columnar") {
      if (!dataEl) throw new Error("LiveWebDoc: falta <lwd-data format=\"columnar\">.");
      rawData = dataEl.textContent.trim();
    } else {
      data = readJSON(dataEl, "lwd-data") || {};
    }
    var agent = readJSON(agentEl, "lwd-agent") || {};

    var meta = {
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

    var views = [];
    var viewEls = Array.prototype.slice.call(document.querySelectorAll("lwd-view"));
    viewEls.forEach(function (viewEl) {
      var def = readJSON(viewEl, "lwd-view") || {};
      var name = viewEl.getAttribute("name") || def.name;
      if (!name) throw new Error("LiveWebDoc: <lwd-view> sin 'name'.");
      views.push({
        name: name,
        description: viewEl.getAttribute("description") || def.description || "",
        from: def.from || null,
        fromView: def.fromView || null,
        sources: def.sources || null,
        select: def.select || null,
        where: def.where || null,
        groupBy: def.groupBy || null,
        orderBy: def.orderBy || null,
        /* AUD-019-03: `||` convertía el 0 en `null`. Un 0 es un valor válido
         * («desde el principio» / «sin límite»), así que se conserva. */
        offset: def.offset != null ? def.offset : null,
        limit: def.limit != null ? def.limit : null,
        parameters: def.parameters || [],
        returns: def.returns || null,
        target: viewEl.getAttribute("target") || def.target || null,
        render: viewEl.getAttribute("render") || def.render || "table",
        label: viewEl.getAttribute("label") || def.label || null
      });
    });

    return {
      schema: schema, data: data, provenance: provenance, meta: meta, views: views,
      dataFormat: dataFormat, dataEncoding: dataEncoding, rawData: rawData
    };
  }

  function init() {
    if (document.lwd && document.lwd.doc) return document.lwd.ready;

    var parsed;
    try {
      parsed = parseDocument();
    } catch (e) {
      console.error(e.message);
      return Promise.reject(e);
    }

    // Forma columnar: la decodificación (y el gzip) son asíncronas.
    if (parsed.dataFormat === "columnar") {
      if (typeof LWDCodec === "undefined") {
        return Promise.reject(new Error("LiveWebDoc: el códec (src/codec.js) no está cargado."));
      }
      return LWDCodec.unpack(parsed.rawData, { gzip: parsed.dataEncoding === "gzip" })
        .then(function (data) {
          parsed.data = data;
          return boot(parsed);
        })
        .catch(function (e) {
          console.error("LiveWebDoc: no se pudieron decodificar los datos: " + e.message);
          throw e;
        });
    }

    return Promise.resolve(boot(parsed));
  }

  function boot(parsed) {
    var doc = new LiveWebDoc(parsed);
    var viewEls = Array.prototype.slice.call(document.querySelectorAll("lwd-view"));

    function renderView(def) {
      var target = null;
      if (def.target) target = document.querySelector(def.target);
      if (!target) {
        // si no hay target, se renderiza dentro del propio <lwd-view>
        target = viewEls.find(function (v) { return (v.getAttribute("name") || "") === def.name; }) || null;
      }
      if (!target) return;
      try {
        renderInto(target, def, doc.view(def.name));
      } catch (e) {
        console.error("LiveWebDoc: error renderizando vista " + def.name + ": " + e.message);
      }
    }

    function renderAll() {
      doc.viewNames().forEach(function (name) {
        var def = doc.views.get(name);
        renderView(def);
      });
    }

    function capabilities() {
      var hasIDB = false;
      try { hasIDB = typeof indexedDB !== "undefined" && !!indexedDB; } catch (e) { hasIDB = false; }
      var subtle = false;
      try { subtle = typeof crypto !== "undefined" && !!crypto.subtle; } catch (e) { subtle = false; }
      return {
        compression: typeof CompressionStream !== "undefined" && typeof DecompressionStream !== "undefined",
        indexedDB: hasIDB,
        subtleCrypto: subtle,
        secureContext: typeof isSecureContext !== "undefined" ? !!isSecureContext : null,
        textDecoder: typeof TextDecoder !== "undefined",
        broadcastChannel: typeof BroadcastChannel !== "undefined",
        transporte: typeof LWDTransport !== "undefined",
        cifrado: typeof LWDTransport !== "undefined" && typeof LWDTransport.cifrar === "function" && subtle,
        persistBackend: typeof LWDPersist !== "undefined" ? LWDPersist.backend() : "none",
        specVersion: typeof LiveWebDoc !== "undefined" && LiveWebDoc.VERSION ? LiveWebDoc.VERSION : null,
        codecVersion: typeof LWDCodec !== "undefined" && LWDCodec.VERSION ? LWDCodec.VERSION : null
      };
    }

    function showError(e) {
      var box = document.getElementById("policy-warnings");
      if (box) {
        var line = document.createElement("p");
        line.className = "lwd-policy-error";
        line.textContent = e && e.message ? e.message : String(e);
        box.appendChild(line);
        box.hidden = false;
      }
    }

    function showPolicy(e) {
      var box = document.getElementById("policy-warnings");
      if (box) {
        var line = document.createElement("p");
        line.className = "lwd-policy-error";
        line.textContent = e.message;
        box.appendChild(line);
        box.hidden = false;
      }
      document.dispatchEvent(new CustomEvent("lwd:policy", { detail: e }));
    }

    // Red local (Ola 3): suscripciones, streaming y sync CRDT sin servidor.
    var hub = typeof LWDStream !== "undefined" ? LWDStream.createHub(doc) : null;
    function needHub() {
      if (!hub) throw new Error("LiveWebDoc: el módulo de red (src/stream.js) no está cargado.");
      return hub;
    }
    var transporte = typeof LWDTransport !== "undefined" ? LWDTransport : null;

    doc.onChange(function (e) {
      if (!e) return;
      if (e.type === "policy") return showPolicy(e);
      // Pull: re-renderiza solo las vistas sucias (o todas si no hay información).
      if (!e.dirty || !e.dirty.length) return renderAll();
      e.dirty.forEach(function (name) {
        if (doc.views.has(name)) renderView(doc.views.get(name));
      });
    });

    var api = {
      doc: doc,
      ready: Promise.resolve(),
      collections: function () { return doc.collections(); },
      collection: function (n) { return doc.collection(n); },
      view: function (n) { return doc.view(n); },
      query: function (n, o) { return doc.query(n, o); },
      setData: function (n, rows) { return doc.setData(n, rows); },
      insert: function (n, row) { return doc.insert(n, row); },
      update: function (n, key, patch) { return doc.update(n, key, patch); },
      remove: function (n, key) { return doc.remove(n, key); },
      export: function () { return doc.export(); },
      // La spec §8 lo promete: volcado completo sin aplicar `noExport`. Es un
      // accesorio de `doc.snapshot()`, necesario para replicar el estado sin
      // tocar la colección excluida.
      snapshot: function () { return doc.snapshot(); },
      policies: function () { return doc.policies(); },
      policyFor: function (n) { return doc.policyFor(n); },
      checkRow: function (n, row) { return doc.checkRow(n, row); },
      validate: function (n) { return doc.validate(n); },
      viewNames: function () { return doc.viewNames(); },
      provenanceFor: function (key) { return doc.provenanceFor(key); },
      agentContract: function () { return doc.agentContract(); },
      viewProvenance: function (n) { return doc.viewProvenance(n); },
      batch: function (fn) { return doc.batch(fn); },
      rowCount: function () { return doc.rowCount(); },
      save: function (opts) {
        return doc.saveState(opts).catch(function (e) { showError(e); throw e; });
      },
      load: function (opts) { return doc.loadState(opts); },
      hasState: function (opts) { return doc.hasState(opts); },
      clearState: function (opts) { return doc.clearState(opts); },
      toCSV: function (n) { return doc.toCSV(n); },
      fromCSV: function (n, text) { return doc.fromCSV(n, text); },
      exportCSV: function () { return doc.exportCSV(); },
      backend: function () { return (typeof LWDPersist !== "undefined" ? LWDPersist.backend() : "none"); },
      capabilities: capabilities,
      contractHash: function () { return doc.contractHash(); },
      contractFingerprint: function () { return doc.contractFingerprint(); },
      // Firma canónica del estado replicado (identidad interoperable, AUD-006).
      stateSignature: function () { return doc.stateSignature(); },
      renderAll: renderAll,
      subscribe: function (c, fn) { return needHub().subscribe(c, fn); },
      stream: function (c, o) { return needHub().stream(c, o); },
      sync: function (o) { return needHub().sync(o); },
      netStats: function () { return hub ? hub.stats() : { soportado: false, broadcast: false }; },
      // Transporte entre máquinas (Ola 3b), sin backend propio.
      connect: function (opts) {
        opts = opts || {};
        if (!transporte) throw new Error("LiveWebDoc: el módulo de transporte (src/transport.js) no está cargado.");
        if (opts.tipo === "http") return transporte.httpHub(doc, opts);
        if (opts.tipo === "file") return transporte.fileHub(doc, opts);
        return transporte.busHub(doc, opts);
      },
      transportSoportado: function () { return !!transporte; },
      onCollectionChange: function (fn) { return doc.onCollectionChange(fn); },
      mergeState: function (other) { return doc.mergeState(other); },
      mergedWith: function (other) { return doc.mergedWith(other); },
      nodeId: function () { return doc.nodeId; },
      setNodeId: function (id) { return doc.setNodeId(id); }
    };

    document.lwd = api;
    window.LiveWebDoc = window.LiveWebDoc || LiveWebDoc;
    window.LiveWebDocRuntime = { renderView: renderView, renderAll: renderAll, parseDocument: parseDocument };

    renderAll();
    document.dispatchEvent(new CustomEvent("lwd:ready", { detail: api }));
    return api.ready;
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
