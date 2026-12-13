#!/usr/bin/env node
/**
 * Carga diferida: el documento abre sin los datos y estos llegan después.
 *
 * Un `.lwd` es autocontenido, pero no tiene por qué mostrarlo todo de una vez.
 * El documento abre con el esqueleto y las vistas vacías; las filas entran
 * cuando llegan, sea por el adaptador de red, por un CSV o por el usuario:
 *
 *   // en el navegador, con un documento ya abierto
 *   const api = await import('./src/core.js');          // o LWD global
 *   document.lwd.insert('lecturas', { hora: '2026-12-05T10:00', valor: 12.5, estacion: 'SNT' });
 *
 *   // o desde CSV, en Node o en el navegador
 *   const { cargarCSV } = require('./tools/diferido.js');
 *   await cargarCSV('lecturas.csv', (filas) => document.lwd.fromCSV('lecturas', filas));
 *
 * Las escrituras pasan por la gobernanza y el CRDT del documento, igual que
 * cualquier otra.
 *
 * @author LiveWebDoc
 * @license MIT
 */
"use strict";

/**
 * Reparte filas en lotes y las aplica sin bloquear la interfaz.
 * @param {string[]} nombres columnas del lote.
 * @param {any[][]} filas valores.
 * @param {(lote:any[])=>void|Promise<void>} aplicar callback por lote.
 * @param {{lote?:number, espera?:number}} [opts]
 */
async function cargarEnLotes(nombres, filas, aplicar, opts) {
  opts = opts || {};
  const tam = opts.lote || 200;
  const espera = typeof opts.espera === "number" ? opts.espera : 0;
  for (let i = 0; i < filas.length; i += tam) {
    const lote = filas.slice(i, i + tam).map((fila) => {
      const filaObj = {};
      nombres.forEach((n, j) => { filaObj[n] = fila[j]; });
      return filaObj;
    });
    await aplicar(lote);
    if (espera && i + tam < filas.length) await new Promise((r) => setTimeout(r, espera));
  }
  return filas.length;
}

/** Lee un CSV y lo reparte en lotes (Node). */
function cargarCSV(ruta, aplicar, opts) {
  const fs = require("node:fs");
  const texto = fs.readFileSync(ruta, "utf8");
  const lineas = texto.split(/\r?\n/).filter((l) => l.length);
  if (!lineas.length) return Promise.resolve(0);
  const nombres = lineas[0].split(",").map((s) => s.trim());
  const filas = lineas.slice(1).map((l) => l.split(",").map((s) => s.trim()));
  return cargarEnLotes(nombres, filas, aplicar, opts);
}

module.exports = { cargarEnLotes: cargarEnLotes, cargarCSV: cargarCSV };
