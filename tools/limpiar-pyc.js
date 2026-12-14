#!/usr/bin/env node
"use strict";
/*
 * Limpia el bytecode de Python (`__pycache__`, `*.pyc`, `*.pyo`) antes de
 * empaquetar. `npm` ejecuta `prepack` en `npm pack` y `npm publish`, y los
 * directorios listados en `files` no se pueden excluir con `.npmignore`.
 *
 *   node tools/limpiar-pyc.js
 */
const fs = require("fs");
const path = require("path");

const RAIZ = path.join(__dirname, "..");
let dirs = 0, ficheros = 0;

function limpiar(d) {
  if (!fs.existsSync(d)) return;
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    const st = fs.statSync(p);
    if (st.isDirectory()) {
      if (f === "__pycache__") {
        fs.rmSync(p, { recursive: true, force: true });
        dirs += 1;
      } else {
        limpiar(p);
      }
    } else if (/\.py[co]$/.test(f)) {
      fs.rmSync(p, { force: true });
      ficheros += 1;
    }
  }
}

limpiar(path.join(RAIZ, "python"));
console.error("limpiar-pyc: " + dirs + " directorios y " + ficheros + " ficheros eliminados");
