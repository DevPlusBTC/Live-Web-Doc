#!/usr/bin/env node
/*!
 * LiveWebDoc — genera `sitemap.xml` y `robots.txt` para los `.lwd` (Ola 4).
 *
 * Uso:
 *   node tools/build-sitemap.js [dirConLW D] [baseURL]
 *
 * Los buscadores rastrean HTML; un `.lwd` **es** HTML autocontenido, así que se
 * indexa igual que una página, con sus metadatos JSON-LD. El sitemap facilita el
 * descubrimiento y `robots.txt` declara el MIME del estándar.
 */
"use strict";

const fs = require("fs");
const path = require("path");

const dir = path.resolve(process.argv[2] || path.join(__dirname, "..", "examples"));
const base = (process.argv[3] || "https://example.test").replace(/\/+$/, "");

const ficheros = fs.readdirSync(dir).filter((f) => f.endsWith(".lwd")).sort();

function escapeXml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function tituloDe(ruta) {
  const html = fs.readFileSync(ruta, "utf8");
  const m = html.match(/<title>([\s\S]*?)<\/title>/);
  return m ? m[1].trim() : file;
}

const entradas = ficheros.map((f) => {
  const st = fs.statSync(path.join(dir, f));
  const lastmod = st.mtime.toISOString().slice(0, 10);
  const url = `${base}/${f}`;
  return `  <url>\n    <loc>${escapeXml(url)}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>monthly</changefreq>\n  </url>`;
});

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Generado por tools/build-sitemap.js: los .lwd son HTML autocontenido indexable. -->
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entradas.join("\n")}
</urlset>
`;

const robots = `# LiveWebDoc: los .lwd son documentos HTML autocontenidos.
# MIME del estándar: application/vnd.livewebdoc
# Para visualización en navegador se sirven como text/html.
User-agent: *
Allow: /

Sitemap: ${base}/sitemap.xml
`;

const sal = path.join(dir, "sitemap.xml");
fs.writeFileSync(sal, sitemap, "utf8");
fs.writeFileSync(path.join(dir, "robots.txt"), robots, "utf8");
console.log(`build-sitemap: ${ficheros.length} documentos → ${path.relative(process.cwd(), sal)} y robots.txt`);
ficheros.forEach((f) => console.log("  - " + f + "  · " + tituloDe(path.join(dir, f))));
