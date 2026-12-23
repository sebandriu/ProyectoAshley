import express from "express";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { pool } from "../../src/config/database.js";
import analytics from "../../src/routes/analyticsRoutes.js";
import kpis from "../../src/routes/kpiRoutes.js";

// Este proceso no importa app.js, dotenv, el cargador de planillas ni las rutas privadas.
const assets = fileURLToPath(new URL("../../../client/dist-demo/", import.meta.url));
const paths = new Set([
  "/kpis/filtros", "/kpis/resumen", "/kpis/evolucion",
  "/analytics/filtros", "/analytics/codigos-ashley", "/analytics/productos/buscar",
  "/analytics/vendedores/buscar", "/analytics/productos", "/analytics/rendimiento",
  "/analytics/cotizaciones", "/analytics/ventas",
]);
const pages = ["/demo/", "/demo/cotizaciones", "/demo/ventas", "/demo/productos", "/demo/tiendas"];

export async function createDemo() {
  const { rows: [role] } = await pool.query(`
    SELECT current_database() AS db, current_user AS usuario,
      current_setting('transaction_read_only') AS lectura,
      has_table_privilege('documentos','INSERT,UPDATE,DELETE,TRUNCATE')
      OR has_table_privilege('detalle_documento','INSERT,UPDATE,DELETE,TRUNCATE') AS escritura
  `);
  if (role.db !== "micapp_demo" || role.usuario !== "micapp_guest" ||
      role.lectura !== "on" || role.escritura) throw Error("Permisos de demo incorrectos.");

  const label = process.env.DEMO_SOURCE === "historico" ? "Histórico con alias" : "Datos simulados";
  const html = readFileSync(assets + "index.html", "utf8")
    .replace(/<html[^>]*>/, `<html lang="es" data-sample="${label}">`)
    .replace(/<title>.*?<\/title>/, "<title>Micapp | Modo de prueba</title>")
    .replace(/<link rel="icon"[^>]*>/, "");
  if (!html.includes('src="/demo/assets/')) throw Error("Falta compilar el cliente de prueba.");
  const app = express();
  app.disable("x-powered-by");
  app.enable("strict routing");
  app.use((req, res, next) => {
    res.set({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    });
    if (!["GET", "HEAD"].includes(req.method)) return res.sendStatus(405);
    if (req.url.length > 4096) return res.sendStatus(414);
    next();
  });
  app.get(["/", "/demo"], (_req, res) => res.redirect("/demo/"));
  app.get(pages, (_req, res) => res.type("html").send(html));
  app.use("/demo/assets", express.static(assets + "assets", { index: false, redirect: false }));

  // Límite global, independiente de cualquier cabecera que envíe el visitante.
  let active = 0, requests = 0, windowStart = Date.now();
  app.use("/demo/api", (req, res, next) => {
    if (!paths.has(req.path)) return res.sendStatus(404);
    if (Date.now() - windowStart >= 10000) {
      windowStart = Date.now();
      requests = 0;
    }
    if (++requests > 600 || active >= 120) return res.status(429).json({ message: "Vuelve a intentar en unos segundos." });
    for (const [key, value] of Object.entries(req.query)) {
      if (typeof value !== "string" || value.length > 1500 ||
          (["desde", "hasta"].includes(key) && !/^(19|20)\d{2}-\d{2}-\d{2}$/.test(value))) {
        return res.status(400).json({ message: "Filtro no válido." });
      }
    }
    active++;
    res.once("close", () => { active--; });
    const send = res.json.bind(res);
    res.json = (value) => send(res.statusCode >= 400
      ? { message: res.statusCode === 400 ? "Revisa los filtros." : "Consulta no disponible." }
      : value);
    next();
  });
  app.use("/demo/api/analytics", analytics);
  app.use("/demo/api/kpis", kpis);
  app.use((_req, res) => res.sendStatus(404));
  app.use((_error, _req, res, _next) => res.sendStatus(500));
  return app;
}
