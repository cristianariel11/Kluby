// PostgreSQL local sin Docker, usando los binarios de embedded-postgres.
// Uso: node scripts/db-local.mjs start | stop | status
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.join(root, ".pgdata");
const logFile = path.join(root, ".pgdata.log");
const port = 5432;
const user = "kluby";
const password = "kluby";
const database = "kluby";

const platformPkg = {
  win32: "windows-x64",
  darwin: process.arch === "arm64" ? "darwin-arm64" : "darwin-x64",
  linux: process.arch === "arm64" ? "linux-arm64" : "linux-x64",
}[process.platform];
const binDir = path.join(root, "node_modules", "@embedded-postgres", platformPkg, "native", "bin");
const exe = (name) => path.join(binDir, process.platform === "win32" ? `${name}.exe` : name);

function run(name, args, { capture = true } = {}) {
  return execFileSync(exe(name), args, {
    stdio: capture ? ["ignore", "pipe", "pipe"] : "ignore",
    encoding: "utf8",
  });
}

function isRunning() {
  try {
    run("pg_ctl", ["-D", dataDir, "status"]);
    return true;
  } catch {
    return false;
  }
}

function init() {
  if (fs.existsSync(path.join(dataDir, "PG_VERSION"))) return;
  console.log("Creando el cluster en .pgdata …");
  const pwFile = path.join(os.tmpdir(), `kluby-pw-${process.pid}`);
  fs.writeFileSync(pwFile, password);
  try {
    run("initdb", ["-D", dataDir, "-U", user, `--pwfile=${pwFile}`, "-A", "scram-sha-256", "-E", "UTF8", "--no-locale"]);
  } finally {
    fs.rmSync(pwFile, { force: true });
  }
}

async function ensureDatabase() {
  const client = new pg.Client({ host: "localhost", port, user, password, database: "postgres" });
  await client.connect();
  const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [database]);
  if (!rowCount) {
    await client.query(`CREATE DATABASE ${database}`);
    console.log(`Base "${database}" creada.`);
  }
  await client.end();
}

async function start() {
  if (!fs.existsSync(binDir)) {
    throw new Error(`No encuentro los binarios de PostgreSQL en ${binDir}. Corré npm install.`);
  }
  init();
  if (!isRunning()) {
    // pg_ctl (a diferencia de postgres directo) también arranca desde una terminal de administrador en Windows.
    // Sin capturar la salida: el servidor hereda los pipes y execFileSync esperaría para siempre.
    try {
      run("pg_ctl", ["-D", dataDir, "-l", logFile, "-o", `-p ${port}`, "-w", "start"], { capture: false });
    } catch {
      throw new Error(`PostgreSQL no arrancó. Revisá ${logFile} (¿el puerto ${port} está ocupado?).`);
    }
  }
  await ensureDatabase();
  console.log(`PostgreSQL listo en localhost:${port} (usuario ${user}, base ${database}).`);
}

function stop() {
  if (!isRunning()) {
    console.log("PostgreSQL no estaba corriendo.");
    return;
  }
  run("pg_ctl", ["-D", dataDir, "-w", "stop"]);
  console.log("PostgreSQL detenido.");
}

const command = process.argv[2] ?? "start";
try {
  if (command === "start") await start();
  else if (command === "stop") stop();
  else if (command === "status") console.log(isRunning() ? "PostgreSQL corriendo." : "PostgreSQL detenido.");
  else throw new Error(`Comando desconocido: ${command}`);
} catch (error) {
  console.error(error.stderr || error.message);
  process.exit(1);
}
