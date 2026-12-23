import { createDemo } from "./public.js";
import { pool } from "../../src/config/database.js";

if (process.env.DB_USER !== "micapp_guest" || process.env.DB_NAME !== "micapp_demo" ||
    process.env.DB_HOST !== "127.0.0.1" || !process.env.DB_PASSWORD || !process.send) {
  throw Error("Inicia la demo desde npm run dev:demo.");
}
pool.on("error", () => console.error("Se perdió una conexión de prueba."));
const app = await createDemo();
const server = app.listen(3002, "127.0.0.1", () => {
  console.log("Demo lista en http://127.0.0.1:3002/demo/ · Solo publica el puerto 3002.");
  process.send("ready");
});
server.requestTimeout = 15000;
server.headersTimeout = 10000;
process.on("disconnect", () => process.exit(0));
