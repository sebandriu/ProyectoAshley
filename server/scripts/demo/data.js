import { randomBytes } from "node:crypto";
import pg from "pg";

// La instancia de prueba solo necesita las columnas usadas por analyticsService y kpiService.
const schema = `
  CREATE TABLE documentos (
    id bigint PRIMARY KEY, tipo_documento text, docentry_sap bigint,
    numero_documento bigint, folio bigint, fecha date, estado_sap text,
    cancelada_sap text, estado_analitico text, tienda text, vendedor text,
    total_neto numeric, total_bruto numeric
  );
  CREATE TABLE detalle_documento (
    id bigint PRIMARY KEY, documento_id bigint REFERENCES documentos(id),
    tipo_linea text, codigo_item text, codigo_ashley text, categoria_general text,
    descripcion text, cantidad numeric, cantidad_abierta numeric,
    total_bruto numeric, target_type integer, target_entry bigint
  );
`;

// Caso ficticio reproducible. En Antofagasta, diciembre de 2026: 60 facturas,
// 6 canceladas, 46 FR y 8 FD válidas, y 12 ofertas pendientes.
const sample = `
  WITH ejemplo AS (
    SELECT row_number() OVER (ORDER BY mes, sucursal, n) AS id, n, mes, sucursal,
      CASE WHEN n <= 46 OR n BETWEEN 55 AND 60 THEN 'FR'
           WHEN n <= 54 THEN 'FD' ELSE 'OF' END AS tipo,
      (n BETWEEN 55 AND 60 OR (mes < DATE '2026-01-01' AND n BETWEEN 30 AND 33)) AS anulada,
      49990 + ((n * 197 + sucursal * 83 + extract(month from mes)::int * 53) % 43) * 10000
        + CASE WHEN mes < DATE '2026-01-01' THEN 90000 ELSE 0 END AS monto
    FROM generate_series(timestamp '2025-01-01', timestamp '2026-12-01', interval '1 month') mes
    CROSS JOIN generate_series(1,3) sucursal
    CROSS JOIN LATERAL generate_series(1, 112 - sucursal * 10) n
  )
  INSERT INTO documentos
    SELECT id, tipo, 100000+id, 200000+id, CASE WHEN tipo <> 'OF' THEN 300000+id END,
      mes::date + ((n-1) % 15), CASE WHEN n BETWEEN 61 AND 72 THEN 'O' ELSE 'C' END,
      CASE WHEN anulada THEN 'Y' ELSE 'N' END,
      CASE WHEN n BETWEEN 61 AND 72 THEN 'PENDIENTE'
           WHEN n > 90 OR (mes < DATE '2026-01-01' AND n > 86) THEN 'CERRADA SIN VENTA'
           WHEN n > 72 THEN 'CONVERTIDA COMPLETA' END,
      (ARRAY['Antofagasta','La Serena','Calama'])[sucursal],
      'Vendedor ' || ((sucursal-1)*4 + n%4+1), round(monto / 1.19), monto
    FROM ejemplo;
  INSERT INTO detalle_documento
    SELECT id, id, 'PRODUCTO', 'SKU-'||k, 'ASH-'||k,
      (ARRAY['Living','Comedor','Dormitorio','Living','Comedor','Dormitorio'])[k],
      (ARRAY['Sofá','Mesa','Velador','Sillón','Silla','Cama'])[k],
      1, CASE WHEN estado_analitico='PENDIENTE' THEN 1 ELSE 0 END, total_bruto,
      CASE WHEN estado_analitico='CONVERTIDA COMPLETA' THEN 13 END,
      CASE WHEN estado_analitico='CONVERTIDA COMPLETA' THEN 1 END
    FROM (SELECT *, (id%6+1)::integer AS k FROM documentos) x;
`;

// Opción explícita: conserva fechas, cantidades, importes y estados comerciales.
// Seudonimiza identificadores antes de transferir. No leer RAW, sesiones, textos libres ni usuarios.
const documents = `
  WITH base AS (
    SELECT row_number() OVER (ORDER BY id) AS k, tipo_documento, fecha,
      CASE WHEN estado_sap IN ('O','C') THEN estado_sap END AS estado_sap,
      cancelada_sap,
      CASE WHEN estado_analitico IN ('CANCELADA','PENDIENTE','CONVERTIDA COMPLETA',
        'CONVERSION PARCIAL','CERRADA SIN VENTA') THEN estado_analitico END AS estado_analitico,
      CASE WHEN upper(trim(tienda))='ANTOFAGASTA' THEN 'Antofagasta'
           ELSE 'Tienda '||dense_rank() OVER (ORDER BY tienda) END AS tienda_demo,
      CASE WHEN vendedor IS NOT NULL THEN 'Vendedor '||dense_rank() OVER (ORDER BY vendedor) END AS vendedor_demo,
      total_neto, total_bruto
    FROM public.documentos WHERE tipo_documento IN ('OF','FR','FD')
  )
  SELECT k AS id, tipo_documento, 100000+k AS docentry_sap, 200000+k AS numero_documento,
    CASE WHEN tipo_documento <> 'OF' THEN 300000+k END AS folio,
    to_char(fecha,'YYYY-MM-DD') AS fecha, estado_sap, cancelada_sap, estado_analitico,
    tienda_demo AS tienda, vendedor_demo AS vendedor, total_neto, total_bruto FROM base
`;

const details = `
  WITH docs AS (
    SELECT id, row_number() OVER (ORDER BY id) AS k FROM public.documentos
    WHERE tipo_documento IN ('OF','FR','FD')
  )
  SELECT row_number() OVER (ORDER BY t.id) AS id, d.k AS documento_id, t.tipo_linea,
    'SKU-'||dense_rank() OVER (ORDER BY t.codigo_item) AS codigo_item,
    CASE WHEN t.codigo_ashley IS NOT NULL THEN 'ASH-'||dense_rank() OVER (ORDER BY t.codigo_ashley) END AS codigo_ashley,
    'Categoría '||dense_rank() OVER (ORDER BY t.categoria_general) AS categoria_general,
    'Producto '||dense_rank() OVER (ORDER BY t.codigo_item) AS descripcion,
    t.cantidad,t.cantidad_abierta,t.total_bruto,
    CASE WHEN t.target_type=13 THEN 13 END AS target_type,
    CASE WHEN t.target_entry>0 THEN 1 END AS target_entry
  FROM public.detalle_documento t JOIN docs d ON d.id=t.documento_id
`;

async function snapshot(dest, sourceConfig) {
  const source = new pg.Client({ ...sourceConfig, connectionTimeoutMillis: 6000 });
  try {
    await source.connect();
    await source.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await source.query("SET LOCAL statement_timeout = '90s'");
    for (const [table, sql] of [["documentos", documents], ["detalle_documento", details]]) {
      await source.query("DECLARE filas NO SCROLL CURSOR FOR " + sql);
      for (;;) {
        const { rows } = await source.query("FETCH 2000 FROM filas");
        if (!rows.length) break;
        await dest.query(`INSERT INTO ${table} SELECT * FROM json_populate_recordset(NULL::${table}, $1::json)`, [JSON.stringify(rows)]);
      }
      await source.query("CLOSE filas");
    }
    await source.query("ROLLBACK");
  } finally {
    await source.end();
  }
}

export async function prepare(db, sourceConfig) {
  const { rows: [target] } = await db.query("SELECT current_database() AS db");
  if (target.db !== "micapp_demo") throw Error("Destino de demo incorrecto.");
  const password = randomBytes(32).toString("hex");
  await db.query("BEGIN");
  try {
    await db.query(schema);
    if (sourceConfig) await snapshot(db, sourceConfig);
    else await db.query(sample);
    const result = await db.query("SELECT 1 FROM documentos LIMIT 1");
    if (!result.rowCount) throw Error("No hay documentos para la demo.");
    await db.query(`
      CREATE INDEX ON documentos(fecha, tienda);
      CREATE INDEX ON detalle_documento(documento_id);
      CREATE INDEX ON detalle_documento(codigo_item);
      ANALYZE documentos;
      ANALYZE detalle_documento;
      CREATE ROLE micapp_guest LOGIN PASSWORD '${password}' CONNECTION LIMIT 12;
      REVOKE ALL ON DATABASE micapp_demo FROM PUBLIC;
      REVOKE ALL ON SCHEMA public FROM PUBLIC;
      GRANT CONNECT ON DATABASE micapp_demo TO micapp_guest;
      GRANT USAGE ON SCHEMA public TO micapp_guest;
      GRANT SELECT ON documentos, detalle_documento TO micapp_guest;
      ALTER ROLE micapp_guest SET default_transaction_read_only=on;
      ALTER ROLE micapp_guest SET statement_timeout='8s';
    `);
    await db.query("COMMIT");
    return password;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}
