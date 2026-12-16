import { publicBugRepo } from "./config.mjs";

export class RemoteError extends Error {
  constructor(kind, message, delay = 0) {
    super(message);
    this.kind = kind;
    this.delay = delay;
  }
}

export function marker(id) { return `Gattolandia · ${id}`; }
const discordOrigin = "https://discord.com/api/v10";
const githubOrigin = "https://api.github.com";
const safeLine = (text) => text.replace(/(?:\n|\r)+/g, " ").trim();

export function messageFor(job) {
  const { payload, submission, target } = job;
  const tag = marker(submission);
  if (target === "dm") return `${tag}\n${job.link}`;
  if (job.kind === "suggestion") return `${tag}\nSuggerimento: ${safeLine(payload.title)}${payload.nickname ? "\nFirma: " + safeLine(payload.nickname) : ""}\n\n${payload.text}`;
  return `${tag}\nCandidatura · conferma 14+\nDiscord: ${payload.discord}\nGitHub: ${payload.github}\nInteresse: ${safeLine(payload.interest)}\nAgente AI: ${safeLine(payload.agent)}\n\n${payload.motivation}`;
}

export function issueFor(job) {
  if (job.kind === "bug") {
    const { page, problem, expected, steps, device, os, browser } = job.payload;
    const sections = [["Pagina", page], ["Problema", problem], ["Atteso", expected], ["Passaggi", steps],
      ["Dispositivo", device], ["Sistema operativo", os], ["Browser", browser]];
    return {
      title: "[Bug sito] " + page,
      body: `<!-- ${marker(job.submission)} -->\n\n` + sections.map(([title, value]) =>
        `## ${title}\n\n` + value.split("\n").map((line) => "    " + line).join("\n")).join("\n\n"),
    };
  }
  return {
    title: `Suggerimento · ${safeLine(job.payload.title)}`,
    body: `<!-- ${marker(job.submission)} -->\n\n${(job.payload.nickname ? "Firma: " + safeLine(job.payload.nickname) + "\n\n" + job.payload.text : job.payload.text).split("\n").map((line) => "    " + line).join("\n")}`,
  };
}

async function remote(url, headers, body, method = body === undefined ? "GET" : "POST") {
  let response;
  try {
    response = await fetch(url, {
      method, redirect: "error", signal: AbortSignal.timeout(8000), headers: { ...headers, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new RemoteError(method === "GET" ? "retry" : "uncertain", "Operazione remota senza risposta.");
  }
  if (response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
    const retry = Math.max(Number(response.headers.get("retry-after")) || 0,
      (Number(response.headers.get("x-ratelimit-reset")) || 0) - Date.now() / 1000, 10);
    throw new RemoteError("retry", "Limite del servizio remoto.", retry * 1000);
  }
  if (response.status >= 500) throw new RemoteError(method === "GET" ? "retry" : "uncertain", "Servizio remoto non disponibile.");
  if (!response.ok) throw new RemoteError("failed", `Servizio remoto: HTTP ${response.status}.`);
  if (response.status === 204) return null;
  try {
    return await response.json();
  } catch {
    throw new RemoteError(method === "GET" ? "retry" : "uncertain", "Risposta remota illeggibile.");
  }
}

export function networkAdapter(config) {
  const env = config.env ?? {};
  const discord = (path, body) => remote(discordOrigin + path, { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}` }, body);
  const github = (repo, path, token, body) => remote(`${githubOrigin}/repos/${repo}${path}`, {
    Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  }, body);
  const issues = (path, body) => github(config.github.issuesRepo, path, env.GITHUB_ISSUES_TOKEN, body);
  const publicIssues = (path, body) => github(publicBugRepo, path, env.GITHUB_PUBLIC_BUG_TOKEN, body);
  const issueRequest = (job) => job.target === "public-issue" ? publicIssues : issues;
  const workflow = "/actions/workflows/pages-snapshot.yml";
  const actions = (path, body) => github(config.github.pagesRepo, path, env.GITHUB_PAGES_TOKEN, body);
  let discordBot;

  async function destination(job) {
    if (job.target === "public-issue") {
      const repository = await publicIssues("");
      if (repository.private !== false || repository.has_issues !== true ||
          repository.full_name?.toLowerCase() !== publicBugRepo) {
        throw new RemoteError("failed", "Destinazione pubblica della vetrina non verificata.");
      }
      return publicBugRepo;
    }
    if (job.target === "issue") {
      const repository = await issues("");
      if (!repository.private || repository.full_name.toLowerCase() !== config.github.issuesRepo.toLowerCase()) {
        throw new RemoteError("failed", "La destinazione issue non è la repository privata configurata.");
      }
      return config.github.issuesRepo;
    }
    if (job.target === "dm") return openDM(config.ids.dmRecipient);
    const id = job.kind === "application" ? config.ids.applications : config.ids.suggestions;
    const channel = await discord(`/channels/${id}`);
    if (channel.guild_id !== config.ids.guild || channel.type !== 0) {
      throw new RemoteError("failed", "Canale Discord fuori dalla destinazione configurata.");
    }
    return id;
  }

  async function openDM(actor) {
    try {
      return (await discord("/users/@me/channels", { recipient_id: actor })).id;
    } catch (error) {
      // Opening the same DM is idempotent on Discord.
      if (error.kind === "uncertain") throw new RemoteError("retry", "Apertura DM da riprovare.");
      throw error;
    }
  }

  async function deliver(job) {
    if (["issue", "public-issue"].includes(job.target)) {
      if (job.target === "public-issue" && (job.kind !== "bug" || job.payload.visual)) {
        throw new RemoteError("failed", "Segnalazione pubblica da revisionare.");
      }
      const result = await issueRequest(job)("/issues", issueFor(job));
      return Number.isInteger(result?.number) && result.number > 0 ? String(result.number) : null;
    }
    return sendDM(job.dest, job.submission, messageFor(job));
  }

  async function sendDM(dest, reference, content) {
    const nonce = Buffer.from(reference.replaceAll("-", ""), "hex").toString("base64url");
    const result = await discord(`/channels/${dest}/messages`, {
      content,
      allowed_mentions: { parse: [], users: [], roles: [], replied_user: false },
      flags: 4, nonce, enforce_nonce: true,
    });
    return result?.id;
  }

  async function find(job) {
    if (["issue", "public-issue"].includes(job.target)) {
      const since = new Date(job.created - 60_000).toISOString();
      for (let page = 1; page <= 4; page++) {
        const rows = await issueRequest(job)(`/issues?state=all&sort=created&direction=desc&per_page=100&page=${page}&since=${encodeURIComponent(since)}`);
        const match = rows.find((item) => !item.pull_request && item.body?.startsWith(`<!-- ${marker(job.submission)} -->\n`));
        if (match) return String(match.number);
        if (rows.length < 100) break;
      }
      return null;
    }
    discordBot ??= (await discord("/users/@me")).id;
    let before = "";
    for (let page = 0; page < 4; page++) {
      const rows = await discord(`/channels/${job.dest}/messages?limit=100${before ? "&before=" + before : ""}`);
      const match = rows.find((item) => item.author?.id === discordBot && item.content?.startsWith(marker(job.submission) + "\n"));
      if (match) return match.id;
      if (rows.length < 100 || Date.parse(rows.at(-1).timestamp) < job.created - 60_000) break;
      before = rows.at(-1).id;
    }
    return null;
  }

  return {
    destination, deliver, find, openDM, sendDM,
    findDM: (dest, reference, created) => find({ dest, submission: reference, created, target: "dm" }),
    link: (channel, id) => `https://discord.com/channels/${config.ids.guild}/${channel}/${id}`,
    async dispatch(release) {
      await actions(workflow + "/dispatches", { ref: config.github.pagesRef, inputs: { revision: release.id } });
    },
    async releaseStatus(release) {
      const query = new URLSearchParams({ event: "workflow_dispatch", branch: config.github.pagesRef, per_page: "100" });
      const { workflow_runs } = await actions(`${workflow}/runs?${query}`);
      const matching = workflow_runs.find((item) => item.display_title === `Pages · ${release.id}`);
      if (!matching) return null;
      const { jobs } = await actions(`/actions/runs/${matching.id}/attempts/${matching.run_attempt}/jobs?per_page=100`);
      const deployment = jobs.find((job) => job.name === "deploy");
      if (deployment?.conclusion === "success") return "online";
      if (matching.status === "completed") return "error";
      return "running";
    },
  };
}

export function simulation(db, hooks = {}) {
  const key = (job) => `${job.submission}:${job.target}`;
  const simulated = (id) => db.get("SELECT result FROM simulated WHERE key=?", id);
  const save = (id, value) => db.run("INSERT OR IGNORE INTO simulated VALUES(?,?)", id, JSON.stringify(value));
  return {
    async destination(job) { return "finto-" + job.target; },
    async openDM(actor) {
      if (actor === "100000000000000005") throw new RemoteError("failed", "DM di prova bloccato.");
      return "dm-finto-" + actor;
    },
    async sendDM(dest, reference, content) {
      await hooks.beforeNotice?.({ dest, reference, content });
      const result = "dm-finto-" + reference;
      await save("notice:" + reference, { result, dest, content });
      await hooks.afterNotice?.({ dest, reference, content });
      return result;
    },
    async findDM(_dest, reference) {
      const row = await simulated("notice:" + reference);
      return row && JSON.parse(row.result).result;
    },
    link: (channel, id) => `https://example.invalid/${channel}/${id}`,
    async deliver(job) {
      await hooks.beforeDelivery?.(job);
      const result = `finto-${job.submission}-${job.target}`;
      const content = ["issue", "public-issue"].includes(job.target) ? issueFor(job) : messageFor(job);
      await save(key(job), { result, content });
      await hooks.afterDelivery?.(job);
      return result;
    },
    async find(job) {
      const row = await simulated(key(job));
      return row && JSON.parse(row.result).result;
    },
    async dispatch(release) {
      const result = await hooks.release?.(release) || "online";
      await save("pages:" + release.id, { result });
    },
    async releaseStatus(release) {
      const row = await simulated("pages:" + release.id);
      return row && JSON.parse(row.result).result;
    },
  };
}

export function ensureRemoteResult(value) {
  if (typeof value !== "string" || !value) throw new RemoteError("uncertain", "Riferimento remoto mancante.");
  return value;
}
