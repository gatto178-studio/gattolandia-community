import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export async function openDatabase(path, local = false) {
  const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { path, local } });
  const pending = new Map();
  let sequence = 0;
  let failure;
  worker.on("message", ({ id, result, error }) => {
    const call = pending.get(id);
    pending.delete(id);
    if (error) call.reject(new Error(error));
    else call.resolve(result);
  });
  function stopped(error) {
    failure = error;
    for (const call of pending.values()) call.reject(error);
    pending.clear();
  }
  worker.on("error", stopped);
  worker.on("exit", () => stopped(new Error("Connessione SQLite chiusa.")));
  function call(commands, transaction = false) {
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      worker.postMessage({ id, commands, transaction });
    });
  }
  await call([]);
  return {
    async all(sql, ...params) { return (await call([{ method: "all", sql, params }]))[0]; },
    async get(sql, ...params) { return (await call([{ method: "get", sql, params }]))[0]; },
    async run(sql, ...params) { return (await call([{ method: "run", sql, params }]))[0]; },
    batch: (commands) => call(commands, true),
    async close() {
      try { await call([{ method: "close" }]); }
      finally { await worker.terminate(); }
    },
  };
}

export function run(sql, ...params) {
  return { method: "run", sql, params };
}

if (!isMainThread) {
  const db = new DatabaseSync(workerData.path);
  db.exec(workerData.local ? "PRAGMA journal_mode = DELETE" : "PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON");
  const latest = db.prepare("PRAGMA user_version").get().user_version;
  if (latest > 8) throw new Error("Schema SQLite più recente del servizio.");
  if (latest === 0) db.exec(readFileSync(new URL("./001-initial.sql", import.meta.url), "utf8"));
  if (latest < 2) db.exec(readFileSync(new URL("./002-community.sql", import.meta.url), "utf8"));
  if (latest < 3) db.exec(readFileSync(new URL("./003-pages-storage.sql", import.meta.url), "utf8"));
  if (latest < 4) db.exec(readFileSync(new URL("./004-gallery.sql", import.meta.url), "utf8"));
  if (latest < 5) db.exec(readFileSync(new URL("./005-diario-categories.sql", import.meta.url), "utf8"));
  if (latest < 6) db.exec(readFileSync(new URL("./006-people.sql", import.meta.url), "utf8"));
  if (latest < 7) db.exec(readFileSync(new URL("./007-roadmap.sql", import.meta.url), "utf8"));
  if (latest < 8) db.exec(readFileSync(new URL("./008-applications.sql", import.meta.url), "utf8"));
  parentPort.on("message", ({ id, commands, transaction }) => {
    try {
      if (transaction) db.exec("BEGIN IMMEDIATE");
      const result = commands.map(({ method, sql, params }) => {
        if (method === "close") {
          if (!workerData.local) db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
          db.close();
          return null;
        }
        return db.prepare(sql)[method](...params);
      });
      if (transaction) db.exec("COMMIT");
      parentPort.postMessage({ id, result });
    } catch (error) {
      if (transaction && db.isTransaction) db.exec("ROLLBACK");
      parentPort.postMessage({ id, error: error.message });
    }
  });
}
