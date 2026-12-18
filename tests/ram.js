"use strict";
/*! Utilidad de memoria para las suites (AUD-018).
 *
 * Por qué existe: los tests que reservan cientos de MB (la bomba gzip de
 * 300 MB, el trozo de 256 MiB, un Chromium) pueden agotar la memoria del
 * sandbox. El kernel los mata con SIGKILL y `node --test` lo reporta como un
 * fallo del archivo, no como un omito: fue lo que rompió la CI de `856411d`
 * («tests 331, pass 326, fail 1» sin nombre de test).
 *
 * La comprobación se hace **al ejecutar el test** y no al cargar el archivo,
 * porque la RAM disponible cambia a lo largo de la suite.
 */
const fs = require("node:fs");

/* Colchón que se deja por debajo del tope del cgroup: el kernel mata el
 * proceso sin avisar cuando se alcanza el tope, y los servicios del sandbox
 * (juicefs, jupyter, el preview) también consumen. */
const COLCHON_CGROUP_MB = 500;

/* Y un colchón sobre la RAM libre del **host**: el asesino es global, no del
 * cgroup (el tope del cgroup casi coincide con la RAM de la máquina), así que
 * la medición que manda es `MemAvailable`. */
const COLCHON_HOST_MB = 100;

/* En un sandbox el tope lo pone el cgroup (`/user`), no la RAM visible del
 * host: `MemAvailable` puede decir que hay 900 MB libres y el cgroup estar a
 * 1,8 GB de su tope. Devuelve `null` donde no aplica (CI estándar). */
function memoriaCgroupMb() {
  try {
    const max = fs.readFileSync("/sys/fs/cgroup/user/memory.max", "utf8").trim();
    if (max === "max") return null;
    const actual = Number(fs.readFileSync("/sys/fs/cgroup/user/memory.current", "utf8"));
    return { actual: Math.floor(actual / 1048576), maximo: Math.floor(Number(max) / 1048576) };
  } catch (e) {
    return null;
  }
}

function memoriaLibreMb() {
  try {
    const m = /MemAvailable:\s+(\d+)\s+kB/.exec(fs.readFileSync("/proc/meminfo", "utf8"));
    if (m) return Math.floor(Number(m[1]) / 1024);
  } catch (e) { /* fuera de Linux, no se limita */ }
  return 99999;
}

/* Margen que el test puede usar con seguridad, en MB. Manda el más restrictivo
 * de los dos: el tope del cgroup y la RAM libre del host menos su colchón. */
function margenMb() {
  const c = memoriaCgroupMb();
  const porCgroup = c ? Math.max(0, c.maximo - COLCHON_CGROUP_MB - c.actual) : Infinity;
  return Math.min(porCgroup, Math.max(0, memoriaLibreMb() - COLCHON_HOST_MB));
}

/* Omite el test si no hay margen para `reservaMb`. Pensado para llamarlo como
 * primera instrucción: `if (siPocaRam(t, 300, "la bomba")) return;` */
function siPocaRam(t, reservaMb, que) {
  const margen = margenMb();
  const traza = `margen=${margen}MB cgroup=${JSON.stringify(memoriaCgroupMb())}`
    + ` libre=${memoriaLibreMb()}MB pide=${reservaMb}MB (${que})`;
  if (process.env.RAM_LOG) {
    try { fs.appendFileSync(process.env.RAM_LOG, new Date().toISOString() + " " + traza + "\n"); } catch (e) { /* sin fichero */ }
  }
  if (process.env.RAM_DEBUG) console.error("[ram] " + traza);
  if (margen < reservaMb) {
    t.skip(margen + " MB de margen: insuficiente para " + que);
    return true;
  }
  return false;
}

module.exports = { siPocaRam, margenMb, memoriaCgroupMb, memoriaLibreMb, COLCHON_CGROUP_MB };
