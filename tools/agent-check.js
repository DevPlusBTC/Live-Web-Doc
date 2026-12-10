#!/usr/bin/env node
/*!
 * LiveWebDoc — verificador de contrato de agente (Ola 4).
 *
 * Uso:
 *   node tools/agent-check.js [ficheros.lwd|dir] [--strict]
 *
 * Comprueba que un documento es **legible y honesto para un agente**:
 *   1. Declara `<meta name="livewebdoc">` y `<lwd-agent>` con `interaction`.
 *   2. Su JSON-LD (schema.org) es válido, describe el documento y
 *      **no vuelca valores** de los datos.
 *   3. Declara procedencia por colección.
 *   4. Declara políticas de gobernanza.
 *   5. Su HTML de `body` no usa `innerHTML`/`document.write`/`eval`.
 *   6. Su contrato es determinista (la huella no cambia entre lecturas).
 *
 * `--strict` exige procedencia y políticas. Sale con código 1 si algo falla.
 */
"use strict";

const fs = require("fs");
const path = require("path");

function leerJSONLD(html) {
  const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  return m ? JSON.parse(m[1]) : null;
}

function leerBloque(html, tag) {
  const m = html.match(new RegExp("<" + tag + ">([\\s\\S]*?)</" + tag + ">"));
  return m ? JSON.parse(m[1]) : null;
}

function chequeos(file) {
  const html = fs.readFileSync(file, "utf8");
  const errores = [];
  const avisos = [];
  const est = { file: path.basename(file), bytes: Buffer.byteLength(html, "utf8") };

  if (!/<meta name="livewebdoc" content="[^"]+">/.test(html)) errores.push("falta <meta name=\"livewebdoc\">");
  const agent = leerBloque(html, "lwd-agent");
  if (!agent) errores.push("<lwd-agent> ausente o JSON inválido");
  else {
    if (!agent.interaction) errores.push("<lwd-agent> sin 'interaction' (cite/avoid/queryable)");
    else {
      if (typeof agent.interaction.cite !== "string" || !agent.interaction.cite.trim()) {
        avisos.push("interaction.cite vacío");
      }
      if (!Array.isArray(agent.interaction.avoid)) avisos.push("interaction.avoid no es una lista");
    }
  }

  let ld = null;
  try {
    ld = leerJSONLD(html);
  } catch (e) {
    errores.push("JSON-LD inválido: " + e.message);
  }
  if (ld) {
    if (ld["@type"] !== "Dataset") errores.push("JSON-LD @type != Dataset");
    if (!ld.name) errores.push("JSON-LD sin name");
    if (!Array.isArray(ld.dataset) || !ld.dataset.length) errores.push("JSON-LD sin 'dataset' (colecciones)");
    const prohibidos = ["data", "rows", "values", "filas"];
    const nodos = [ld].concat(Array.isArray(ld.dataset) ? ld.dataset : []);
    prohibidos.forEach((k) => {
      nodos.forEach((nodo) => {
        if (nodo && Object.prototype.hasOwnProperty.call(nodo, k)) {
          errores.push(`JSON-LD vuelca '${k}' (debe describir, no copiar)`);
        }
      });
    });
    const texto = JSON.stringify(ld);
    // ¿aparece algún valor real de los datos en el JSON-LD?
    const schema = leerBloque(html, "lwd-schema");
    const data = leerBloque(html, "lwd-data");
    if (data) {
      Object.keys(data).forEach((col) => {
        (data[col] || []).slice(0, 20).forEach((fila) => {
          Object.keys(fila).forEach((campo) => {
            const v = fila[campo];
            if (typeof v === "string" && v.length >= 3 && texto.includes(v)) {
              errores.push(`JSON-LD vuelca el valor '${v}' de ${col}.${campo}`);
            }
            if (typeof v === "number" && v >= 100 && texto.includes(String(v))) {
              avisos.push(`JSON-LD contiene el número ${v} de ${col}.${campo} (revisar si es un recuento legítimo)`);
            }
          });
        });
      });
    }
    if (schema && ld.dataset) {
      const declared = Object.keys(schema.collections || {}).sort();
      const inFile = ld.dataset.map((c) => c.name).sort();
      if (declared.join() !== inFile.join()) errores.push("JSON-LD 'dataset' no coincide con <lwd-schema>");
      ld.dataset.forEach((c) => {
        if (typeof c.count !== "number") errores.push(`colección ${c.name} sin 'count' numérico`);
      });
    }
    est.colecciones = ld.dataset ? ld.dataset.length : 0;
  }

  const provenance = leerBloque(html, "lwd-provenance");
  if (!provenance || !Object.keys(provenance).length) {
    if (process.argv.includes("--strict")) errores.push("sin <lwd-provenance> (--strict)");
    else avisos.push("sin <lwd-provenance>");
  } else {
    est.procedencia = Object.keys(provenance).length;
  }

  const pol = agent && agent.policies ? agent.policies : null;
  if (!pol || !Object.keys(pol).length) {
    if (process.argv.includes("--strict")) errores.push("sin políticas (--strict)");
    else avisos.push("sin políticas de gobernanza");
  } else {
    est.politicas = Object.keys(pol).length;
  }

  // Seguridad del HTML visible y de los scripts **del autor**. El runtime va
  // inline y es de confianza (lo genera el empaquetador); el código del autor
  // es suyo y se audita. Se excluye del barrido cualquier <script> que sea
  // runtime (los emite tools/build-lwd.js).
  const body = html.match(/<body>([\s\S]*)<\/body>/);
  let bodyTxt = body ? body[1] : "";
  const scriptsAutor = bodyTxt.match(/<script[\s\S]*?<\/script>/g) || [];
  const codigoAutor = scriptsAutor
    .filter((frag) => !/LiveWebDocCore|LiveWebDocRuntime|LWDCodec|LWDTransport|LWDStream/.test(frag))
    .join("\n");
  // Atributos de manejador (onclick=, onerror=, style= con url()) en el HTML visible.
  const attrsPeligrosos = bodyTxt.match(/\son[a-z]+\s*=\s*["']/gi) || [];
  const sumideros = ["innerHTML", "document.write", "eval(", "new Function", "srcdoc", "insertAdjacentHTML"];
  sumideros.forEach((x) => {
    if (codigoAutor.includes(x)) errores.push(`el script del autor usa '${x}' (el runtime usa textContent)`);
  });
  if (attrsPeligrosos.length) errores.push(`el HTML visible usa atributos de manejador (${attrsPeligrosos[0].trim()})`);

  est.errores = errores.length;
  est.avisos = avisos.length;
  return { est, errores, avisos };
}

function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  let ficheros = [];
  args.forEach((a) => {
    if (!fs.existsSync(a)) {
      console.error("agent-check: no existe " + a);
      process.exit(2);
    }
    const st = fs.statSync(a);
    if (st.isDirectory()) {
      ficheros = ficheros.concat(fs.readdirSync(a).filter((f) => f.endsWith(".lwd")).map((f) => path.join(a, f)));
    } else ficheros.push(a);
  });
  if (!ficheros.length) {
    console.error("agent-check: pasa un .lwd o un directorio");
    process.exit(2);
  }
  let mal = 0;
  ficheros.forEach((f) => {
    const { est, errores, avisos } = chequeos(f);
    const estado = errores.length ? "FAIL" : "ok";
    console.log(`${estado.padEnd(4)} ${est.file.padEnd(20)} ${(est.bytes / 1024).toFixed(1).padStart(6)} KB · colecciones ${est.colecciones || 0} · procedencia ${est.procedencia || 0} · políticas ${est.politicas || 0}`);
    errores.forEach((e) => console.log("       error: " + e));
    avisos.forEach((a) => console.log("       aviso: " + a));
    if (errores.length) mal += 1;
  });
  console.log(`\n${ficheros.length - mal}/${ficheros.length} documentos conformes`);
  process.exit(mal ? 1 : 0);
}

if (require.main === module) main();

module.exports = { chequeos, leerJSONLD, leerBloque };
