// Se ejecuta contra la demo local encendida, antes de activar Funnel.
import test from "node:test";
import assert from "node:assert/strict";

const base = "http://127.0.0.1:3002";
function request(path, method = "GET") {
  return fetch(base + path, { method, redirect: "manual", signal: AbortSignal.timeout(15000) });
}

test("El QR abre la demo sin iniciar sesión", async () => {
  for (const path of ["/", "/demo"]) {
    const res = await request(path);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "/demo/");
  }
  for (const page of ["", "ventas", "cotizaciones", "productos", "tiendas"]) {
    const res = await request("/demo/" + page);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("set-cookie"), null);
    const html = await res.text();
    assert.match(html, /data-sample="(Datos simulados|Histórico con alias)"/);
    const asset = html.match(/src="(\/demo\/assets\/[^"]+\.js)"/)[1];
    assert.equal((await request(asset, "HEAD")).status, 200);
  }
});

test("La demo no publica rutas privadas, importaciones ni operaciones de escritura", async () => {
  for (const path of ["/api/auth/session", "/api/analytics/ventas", "/demo/login",
    "/demo/importacion", "/demo/api/importaciones", "/demo/api/auth/session"]) {
    assert.equal((await request(path)).status, 404, path);
  }
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    for (const path of ["/demo/api/importaciones", "/demo/api/analytics/ventas"]) {
      assert.equal((await request(path, method)).status, 405, method + " " + path);
    }
  }
});

test("Los informes responden y las cifras de ejemplo coinciden", async () => {
  const html = await (await request("/demo/")).text();
  const simulated = html.includes('data-sample="Datos simulados"');
  const filters = await (await request("/demo/api/analytics/filtros")).json();
  const end = filters.periodoDisponible.hasta;
  const query = new URLSearchParams({
    desde: end.slice(0, 7) + "-01", hasta: end, q: "S",
    tienda: simulated ? "Antofagasta" : (filters.tiendas[0] || ""),
  });
  for (const path of ["analytics/filtros", "analytics/codigos-ashley",
    "analytics/productos/buscar", "analytics/vendedores/buscar", "analytics/productos",
    "analytics/rendimiento", "analytics/cotizaciones", "analytics/ventas",
    "kpis/resumen", "kpis/evolucion", "kpis/filtros"]) {
    const res = await request("/demo/api/" + path + "?" + query);
    assert.equal(res.status, 200, path);
    const data = await res.json();
    if (simulated && path === "analytics/ventas") assert.equal(data.resumen.validas, 54);
    if (simulated && path === "analytics/cotizaciones") assert.equal(data.resumen.pendientes, 12);
  }
});
