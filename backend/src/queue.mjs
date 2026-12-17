import { formEnabled } from "./config.mjs";
import { RemoteError, ensureRemoteResult } from "./integrations.mjs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const hour = 3600_000;

export async function makeQueue(config, db, adapter, noticeWork) {
  await db.run("UPDATE deliveries SET state='uncertain', next=? WHERE state='processing'", Date.now());
  await db.run("UPDATE releases SET phase='reconcile', next=? WHERE status='pending' AND phase='dispatching'", Date.now());
  let busy = false;
  let active;
  let lastCleanup = 0;

  function logDiscordFailure(job, error) {
    if (error?.service !== "Discord") return;
    const destination = job.target === "dm" ? "owner-dm" :
      job.kind === "application" ? "applications-channel" : "suggestions-channel";
    console.warn(JSON.stringify({ event: "discord_delivery", destination, reference: job.submission,
      operation: error.operation || "unknown", http: error.httpStatus || 0, code: error.discordCode, kind: error.kind }));
  }

  async function delivery(row, now) {
    const { submission, target } = row;
    const job = { ...row, payload: JSON.parse(row.payload) };
    const update = (state, note = "", delay = 0, remote = "") => db.run(
      "UPDATE deliveries SET state=?, note=?, next=?, remote=? WHERE submission=? AND target=?",
      state, note, now + delay, remote, submission, target);
    if (target === "dm") {
      const parent = await db.get("SELECT * FROM deliveries WHERE submission=? AND target='discord'", submission);
      if (parent.state === "failed" || parent.state === "review") {
        await update("skipped", "Messaggio della candidatura non confermato.");
        return;
      }
      if (parent.state !== "sent") {
        await update("queued", "", config.tick * 4);
        return;
      }
      job.link = adapter.link(parent.dest, parent.remote);
    }
    if (target === "discord" && job.kind === "suggestion") {
      const issue = await db.get("SELECT state,remote FROM deliveries WHERE submission=? AND target='issue'", submission);
      if (issue?.state === "failed" || issue?.state === "review" || issue?.state === "skipped") {
        await update("skipped", "Il messaggio Discord resta sospeso: issue non consegnata o da verificare.");
        return;
      }
      if (issue?.state !== "sent") {
        await update("queued", "In attesa della issue confermata.", config.tick * 4);
        return;
      }
      const issueRepo = config.github?.issuesRepo || (config.local ? "gatto178-studio/gattolandia" : "");
      const expected = `https://github.com/${issueRepo}/issues/`;
      const issueNumber = typeof issue.remote === "string" && issue.remote.startsWith(expected) ? issue.remote.slice(expected.length) : "";
      if (!/^[1-9]\d*$/.test(issueNumber)) {
        await update("failed", "Issue già consegnata, ma il suo URL non è disponibile. Verifica manuale necessaria.");
        return;
      }
      job.issueUrl = issue.remote;
      job.issueNumber = Number(issueNumber);
    }
    const delay = Math.min(config.tick * 2 ** Math.min(row.attempts + 1, 7), hour);
    await db.run("UPDATE deliveries SET state='processing', attempts=attempts+1 WHERE submission=? AND target=?", submission, target);
    try {
      if (row.state === "uncertain" && job.dest) {
        const found = await adapter.find(job);
        if (found) await update("sent", "", 0, found);
        else if (row.attempts >= 8) await update("review", "Esito non verificabile: necessario riscontro manuale.");
        else await update("uncertain", "Verifica dell’operazione precedente.", delay);
        return;
      }
      // Persist the destination before a remote write. A restart can then reconcile it.
      job.dest = await adapter.destination(job);
      await db.run("UPDATE deliveries SET dest=? WHERE submission=? AND target=?", job.dest, submission, target);
      await update("sent", "", 0, ensureRemoteResult(await adapter.deliver(job)));
    } catch (error) {
      logDiscordFailure(job, error);
      const kind = error instanceof RemoteError ? error.kind : "uncertain";
      const note = error instanceof RemoteError ? error.message : "Errore durante l’invio.";
      if (row.state === "uncertain" && job.dest) {
        await update(row.attempts >= 8 ? "review" : "uncertain", note, delay);
      } else if (kind === "retry" && row.attempts < 8) {
        await update("queued", note, Math.max(delay, error.delay || 0));
      } else if (kind === "uncertain") {
        await update(row.attempts >= 8 ? "review" : "uncertain", note, delay);
      } else {
        await update("failed", note);
      }
    }
  }

  async function release(row, now) {
    const stop = (status, note = "") => db.run(
      "UPDATE releases SET phase='done', status=?, note=?, updated=? WHERE id=? AND status='pending'",
      status, note, now, row.id);
    const later = (phase, delay, note = "") => db.run(
      "UPDATE releases SET phase=?, next=?, note=?, updated=?, attempts=attempts+1 WHERE id=? AND status='pending'",
      phase, now + delay, note, now, row.id);
    try {
      if (row.phase === "queued") {
        const archive = await readFile(join(config.data, "snapshots", `${row.id}.zip`));
        await adapter.uploadSnapshot(row, archive);
        await db.run("UPDATE releases SET phase='dispatching' WHERE id=? AND status='pending'", row.id);
        await adapter.dispatch(row);
        await later("reconcile", config.tick);
        return;
      }
      const result = await adapter.releaseStatus(row);
      if (result?.status === "online" && result.digest === row.digest && Number.isSafeInteger(result.runId) &&
          Number.isSafeInteger(result.attempt)) {
        await db.run("UPDATE releases SET workflow_run_id=?,workflow_run_attempt=? WHERE id=? AND status='pending'",
          result.runId, result.attempt, row.id);
        await stop("online");
      }
      else if (result === "error") await stop("error", "Il runner ha segnalato un deploy non riuscito.");
      else if (result?.status === "error") {
        const diagnostics = Array.isArray(result.diagnostics) ? result.diagnostics.slice(0, 3).map((item) => {
          const phase = typeof item.phase === "string" && /^[a-z0-9-]{1,41}$/i.test(item.phase) ? item.phase : item.stage;
          const stage = typeof item.stage === "string" && /^[a-z-]{1,20}$/i.test(item.stage) ? item.stage : "runner";
          const http = Number.isInteger(item.http) && item.http >= 100 && item.http <= 599 ? ` HTTP ${item.http}` : "";
          return `${stage}:${phase}${http}`;
        }).join("; ") : "runner:errore";
        const runUrl = typeof result.runUrl === "string" && /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/actions\/runs\/[1-9]\d*$/.test(result.runUrl) ? result.runUrl : "";
        if (Number.isSafeInteger(result.runId) && Number.isSafeInteger(result.attempt)) {
          await db.run("UPDATE releases SET workflow_run_id=?,workflow_run_attempt=? WHERE id=? AND status='pending'",
            result.runId, result.attempt, row.id);
        }
        await stop("error", `RUN_FAILURE|${diagnostics}|${runUrl}`.slice(0, 400));
      }
      else if (result?.status === "running") {
        if (Number.isSafeInteger(result.runId) && Number.isSafeInteger(result.attempt)) {
          await db.run("UPDATE releases SET workflow_run_id=?,workflow_run_attempt=? WHERE id=? AND status='pending'",
            result.runId, result.attempt, row.id);
        }
        await later("reconcile", Math.min(hour, config.tick * 8));
      } else if (result === "online" && config.local) await stop("online");
      else await later("reconcile", Math.min(hour, config.tick * 8),
        now - row.created > hour ? "Conferma del deploy ancora assente. Controlla la revisione nel runner." : "");
    } catch (error) {
      if (row.phase === "queued" && error instanceof RemoteError && error.kind === "failed") {
        await stop("error", error.message);
      } else if (row.phase === "queued" && error instanceof RemoteError && error.kind === "retry") {
        await later("queued", Math.max(config.tick, error.delay), error.message);
      } else if (row.phase === "queued" && !(error instanceof RemoteError)) {
        await stop("error", "Preparazione o caricamento dello snapshot non riusciti.");
      } else {
        await later("reconcile", Math.min(hour, config.tick * 8), "In attesa di verifica del runner.");
      }
    }
  }

  async function work() {
    const now = Date.now();
    if (now - lastCleanup > hour) {
      lastCleanup = now;
      await db.run("DELETE FROM sessions WHERE expires<=?", now);
      await db.run("DELETE FROM oauth_states WHERE expires<=?", now);
      await db.run("DELETE FROM rates WHERE expires<=?", now);
      if (config.publish && config.pagesReady && adapter.expireSnapshot) {
        const expired = await db.all(`SELECT id FROM releases
          WHERE status IN ('online','error') AND storage_deleted_at IS NULL AND updated<?
          ORDER BY updated LIMIT 100`, now - 30 * 86400_000);
        for (const release of expired) {
          try {
            await adapter.expireSnapshot(release);
            await db.run("UPDATE releases SET storage_deleted_at=? WHERE id=? AND status IN ('online','error') AND storage_deleted_at IS NULL",
              now, release.id);
          } catch (error) {
            console.warn(JSON.stringify({ event: "pages_snapshot_expire", status: error.httpStatus || 0,
              kind: error.kind || "error" }));
          }
        }
      }
      await db.run(`DELETE FROM submissions WHERE created<? AND NOT EXISTS (
        SELECT 1 FROM deliveries WHERE submission=submissions.id AND state IN ('queued','uncertain','processing','review')
      )`, now - config.retentionDays * 86400_000);
      if (config.newsletter) {
        const cutoff = now - config.noticeRetentionDays * 86400_000;
        await db.run(`DELETE FROM notice_jobs WHERE created<?
          AND state IN ('accepted','blocked','error','cancelled')
          AND (kind<>'test' OR NOT EXISTS (
            SELECT 1 FROM followers WHERE actor=notice_jobs.actor AND generation=notice_jobs.generation
            AND (state='active' OR (state IN ('accepted','pending') AND expires>?))
          ))`, cutoff, now);
        await db.run(`DELETE FROM followers WHERE updated<? AND state<>'active'
          AND (expires=0 OR expires<?)
          AND NOT EXISTS(SELECT 1 FROM notice_jobs WHERE actor=followers.actor AND generation=followers.generation
            AND state IN ('queued','sending','uncertain'))`, cutoff, now);
      }
    }
    if (config.collect) {
      const job = await db.get(`SELECT deliveries.*, s.kind, s.payload, s.created FROM deliveries
        JOIN submissions s ON s.id=deliveries.submission
        WHERE state IN ('queued','uncertain') AND next<=?
          AND ((s.kind='application' AND ?) OR (s.kind='suggestion' AND ?))
        ORDER BY next, target LIMIT 1`, now,
      Number(formEnabled(config, "application")), Number(formEnabled(config, "suggestion")));
      if (job) await delivery(job, now);
    }
    await noticeWork(now);
    if (config.publish) {
      const pending = config.publish && config.pagesReady && await db.get("SELECT id,phase,created,digest,workflow_run_id,workflow_run_attempt FROM releases WHERE status='pending' AND next<=?", now);
      if (pending) await release(pending, now);
    }
  }

  function tick() {
    if (busy) return active;
    busy = true;
    active = work().catch(() => { console.error("La coda NAS ha incontrato un errore interno."); })
      .finally(() => { busy = false; });
    return active;
  }

  const timer = setInterval(tick, config.tick);
  return { tick, async close() { clearInterval(timer); await active; } };
}
