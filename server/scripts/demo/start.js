import { execFileSync, fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { readFileSync } from "node:fs";
import dotenv from "dotenv";
import pg from "pg";
import { prepare } from "./data.js";

const server = fileURLToPath(new URL("../../", import.meta.url));
const client = fileURLToPath(new URL("../../../client/", import.meta.url));
const name = "micapp-demo-" + randomBytes(6).toString("hex");
const admin = randomBytes(32).toString("hex");
const children = [];
const history = process.argv.includes("--historico-autorizado");
let created = false;
let exiting = false;

function docker(...args) {
  return execFileSync("docker", args, {
    encoding: "utf8", env: { ...process.env, POSTGRES_PASSWORD: admin },
    stdio: ["ignore","pipe","inherit"], windowsHide: true,
  }).trim();
}

function stop(code) {
  if (exiting) return;
  exiting = true;
  for (const child of children) child.kill();
  if (created) {
    try { docker("rm", "-f", name); }
    catch { console.error("Revisa el contenedor temporal:", name); }
  }
  process.exit(code);
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => stop(0));

function run(file, env) {
  const child = fork(file, [], { cwd: server, env, execArgv: [] });
  children.push(child);
  child.once("error", () => stop(1));
  child.once("exit", code => stop(code ?? 1));
  return child;
}

async function connect(port) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const db = new pg.Client({ host: "127.0.0.1", port, database: "micapp_demo",
      user: "postgres", password: admin, connectionTimeoutMillis: 1500 });
    try { await db.connect(); return db; }
    catch { await db.end().catch(() => {}); await sleep(500); }
  }
  throw Error("PostgreSQL de prueba no respondió a tiempo.");
}

try {
  if (process.argv.slice(2).some(arg => arg !== "--historico-autorizado")) {
    throw Error("Opción no reconocida.");
  }
  const config = { ...dotenv.parse(readFileSync(server + ".env")), ...process.env };
  const source = history ? {
    host: config.DB_HOST, port: Number(config.DB_PORT || 5432),
    database: config.DB_NAME, user: config.DB_USER, password: config.DB_PASSWORD,
  } : null;
  if (source && (!source.host || !source.database || !source.user || !source.password)) {
    throw Error("Verifica la configuración DB_ en server/.env.");
  }

  console.log("Compilando el cliente para invitados…");
  execFileSync(process.execPath, [process.env.npm_execpath, "run", "build:demo"],
    { cwd: client, stdio: "inherit" });
  console.log(history
    ? "HISTÓRICO: las fechas, cantidades y cifras comerciales serán visibles. Usa solo datos autorizados."
    : "Modo de prueba con datos simulados.");
  docker("run", "--rm", "-d", "--name", name, "--label", "micapp.temporary=demo",
    "-e", "POSTGRES_PASSWORD", "-e", "POSTGRES_DB=micapp_demo",
    "-p", "127.0.0.1::5432", "postgres:17-alpine");
  created = true;
  const port = Number(docker("port", name, "5432/tcp").split(":").pop());
  if (!Number.isInteger(port) || port < 1) throw Error("Puerto de prueba inválido.");
  const db = await connect(port);
  let password;
  try { password = await prepare(db, source); }
  finally { await db.end(); }

  // El proceso público solo recibe el usuario temporal. No hereda el .env privado.
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => /^(PATH|SystemRoot|TEMP|TMP|WINDIR)$/i.test(key)));
  const guest = run("scripts/demo/serve.js", {
    ...env, NODE_ENV: "production", DB_HOST: "127.0.0.1", DB_PORT: String(port),
    DB_NAME: "micapp_demo", DB_USER: "micapp_guest", DB_PASSWORD: password,
    DEMO_SOURCE: history ? "historico" : "simulado",
  });
  guest.once("message", () => run("src/app.js", { ...process.env, MICAPP_WITH_DEMO: "1" }));
} catch (error) {
  console.error("No se pudo iniciar la demo.", error.code || error.message);
  console.error("Revisa Docker Desktop, el servicio postgres, server/.env y las dependencias de client y server.");
  stop(1);
}
