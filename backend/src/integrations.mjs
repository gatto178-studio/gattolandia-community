import { publicBugRepo } from "./config.mjs";

export class RemoteError extends Error {
  constructor(kind, message, delay = 0, details = {}) {
    super(message);
    this.kind = kind;
    this.delay = delay;
    this.service = details.service || "";
    this.httpStatus = details.httpStatus || 0;
    this.discordCode = Number.isInteger(details.discordCode) ? details.discordCode : null;
  }
}

export function marker(id) { return `Gattolandia · ${id}`; }
const discordOrigin = "https://discord.com/api/v10";
const githubOrigin = "https://api.github.com";
const safeLine = (text) => text.replace(/(?:\n|\r)+/g, " ").trim();
const colors = { application: 0xc98b4b, suggestion: 0x318e91, notice: 0x536d78 };
const allowedMentions = { parse: [], users: [], roles: [], replied_user: false };
const clipped = (value, limit) => String(value ?? "").slice(0, limit);
const actionRow = (...components) => ({ type: 1, components });
const linkButton = (label, href) => ({ type: 2, style: 5, label, url: href });

function embedMessage(embed, components = []) {
  return { embeds: [embed], ...(components.length ? { components } : {}), allowed_mentions: allowedMentions };
}

export function messageFor(job) {
  const { payload, submission, target } = job;
  const tag = marker(submission);
  if (target === "dm") {
    return embedMessage({
      title: "Candidatura consegnata",
      description: `La candidatura è stata consegnata al canale riservato. Riferimento: \`${submission}\`.`,
      color: colors.application,
      footer: { text: tag },
    });
  }
  if (job.kind === "suggestion") {
    if (!Number.isInteger(job.issueNumber) || typeof job.issueUrl !== "string" ||
        !new RegExp(`^https://github\\.com/[A-Za-z0-9-]+/[A-Za-z0-9_.-]+/issues/${job.issueNumber}$`).test(job.issueUrl)) {
      throw new RemoteError("failed", "Issue confermata senza un link verificabile.");
    }
    return embedMessage({
      title: clipped(payload.title, 256),
      description: clipped(payload.text, 4096),
      color: colors.suggestion,
      ...(payload.nickname ? { fields: [{ name: "Proposto da", value: clipped(payload.nickname, 1024), inline: true }] } : {}),
      footer: { text: tag },
    }, [actionRow(linkButton(`Apri issue #${job.issueNumber}`, job.issueUrl))]);
  }
  return embedMessage({
    title: "Nuova candidatura · Gattolandia",
    description: "Nuova richiesta per contribuire al progetto.",
    color: colors.application,
    fields: [
      { name: "Discord", value: clipped(payload.discord, 1024), inline: true },
      { name: "GitHub", value: clipped(payload.github, 1024), inline: true },
      { name: "Conferma età", value: "Almeno 14 anni", inline: true },
      { name: "Interesse", value: clipped(payload.interest, 1024), inline: true },
      { name: "Agente AI", value: clipped(payload.agent, 1024), inline: true },
      { name: "Motivazione", value: clipped(payload.motivation, 1024) },
    ],
    footer: { text: tag },
  });
}

export function issueFor(job) {
  return {
    title: `Suggerimento · ${safeLine(job.payload.title)}`,
    body: `<!-- ${marker(job.submission)} -->\n\n${(job.payload.nickname ? "Firma: " + safeLine(job.payload.nickname) + "\n\n" + job.payload.text : job.payload.text).split("\n").map((line) => "    " + line).join("\n")}`,
  };
}

export function publicBugIssue(fields) {
  const sections = [["Pagina", fields.page], ["Problema", fields.problem], ["Atteso", fields.expected],
    ["Passaggi", fields.steps], ["Dispositivo", fields.device], ["Sistema operativo", fields.os],
    ["Browser", fields.browser]];
  return {
    title: `[Bug sito] ${fields.page}`,
    body: sections.map(([title, value]) => `## ${title}\n\n` +
      value.split("\n").map((line) => `    ${line}`).join("\n")).join("\n\n"),
  };
}

async function remote(url, headers, body, method = body === undefined ? "GET" : "POST", service = "servizio", fetchImpl = fetch) {
  let response;
  try {
    response = await fetchImpl(url, {
      method, redirect: "error", signal: AbortSignal.timeout(8000), headers: { ...headers, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new RemoteError(method === "GET" ? "retry" : "uncertain", "Operazione remota senza risposta.", 0,
      { service, httpStatus: 0 });
  }
  let errorBody;
  if (!response.ok && response.status !== 204) errorBody = await response.json().catch(() => null);
  const discordCode = service === "Discord" && Number.isInteger(errorBody?.code) ? errorBody.code : null;
  if (response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
    const retry = Math.max(Number(response.headers.get("retry-after")) || 0,
      (Number(response.headers.get("x-ratelimit-reset")) || 0) - Date.now() / 1000, 10);
    throw new RemoteError("retry", "Limite del servizio remoto.", retry * 1000,
      { service, httpStatus: response.status, discordCode });
  }
  if (response.status >= 500) throw new RemoteError(method === "GET" ? "retry" : "uncertain", "Servizio remoto non disponibile.", 0,
    { service, httpStatus: response.status, discordCode });
  if (!response.ok) throw new RemoteError("failed", `Servizio remoto: HTTP ${response.status}${discordCode ? ` · Discord ${discordCode}` : ""}.`, 0,
    { service, httpStatus: response.status, discordCode });
  if (response.status === 204) return null;
  try {
    return await response.json();
  } catch {
    throw new RemoteError(method === "GET" ? "retry" : "uncertain", "Risposta remota illeggibile.", 0,
      { service, httpStatus: response.status, discordCode });
  }
}

export function networkAdapter(config, options = {}) {
  const env = config.env ?? {};
  const adapters = typeof options === "function" ? { publicBugFetch: options } : options;
  const fetchImpl = adapters.fetchImpl || fetch;
  const publicBugFetch = adapters.publicBugFetch || fetchImpl;
  const discord = (path, body) => remote(discordOrigin + path, { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}` }, body,
    body === undefined ? "GET" : "POST", "Discord", fetchImpl);
  const github = (repo, path, token, body) => remote(`${githubOrigin}/repos/${repo}${path}`, {
    Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  }, body, body === undefined ? "GET" : "POST", "GitHub", fetchImpl);
  const issues = (path, body) => github(config.github.issuesRepo, path, env.GITHUB_ISSUES_TOKEN, body);
  const workflow = "/actions/workflows/pages-snapshot.yml";
  const actions = (path, body) => github(config.github.pagesRepo, path, env.GITHUB_PAGES_TOKEN, body);
  let discordBot;

  async function destination(job) {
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
    if (job.target === "issue") {
      const result = await issues("/issues", issueFor(job));
      const expected = `https://github.com/${config.github.issuesRepo}/issues/${result?.number}`;
      if (!Number.isInteger(result?.number) || result.number < 1 || result.html_url !== expected) {
        throw new RemoteError("uncertain", "Risposta GitHub senza URL issue verificabile.", 0, { service: "GitHub" });
      }
      return result.html_url;
    }
    return sendDM(job.dest, job.submission, messageFor(job));
  }

  async function sendDM(dest, reference, content) {
    const nonce = Buffer.from(reference.replaceAll("-", ""), "hex").toString("base64url");
    const result = await discord(`/channels/${dest}/messages`, { ...content, allowed_mentions: allowedMentions, nonce, enforce_nonce: true });
    return result?.id;
  }

  async function find(job) {
    if (job.target === "issue") {
      const since = new Date(job.created - 60_000).toISOString();
      for (let page = 1; page <= 4; page++) {
        const rows = await issues(`/issues?state=all&sort=created&direction=desc&per_page=100&page=${page}&since=${encodeURIComponent(since)}`);
        const match = rows.find((item) => !item.pull_request && item.body?.startsWith(`<!-- ${marker(job.submission)} -->\n`));
        if (match && Number.isInteger(match.number) && match.html_url === `https://github.com/${config.github.issuesRepo}/issues/${match.number}`) return match.html_url;
        if (rows.length < 100) break;
      }
      return null;
    }
    discordBot ??= (await discord("/users/@me")).id;
    let before = "";
    for (let page = 0; page < 4; page++) {
      const rows = await discord(`/channels/${job.dest}/messages?limit=100${before ? "&before=" + before : ""}`);
      const match = rows.find((item) => item.author?.id === discordBot && item.embeds?.some((embed) => embed.footer?.text === marker(job.submission)));
      if (match) return match.id;
      if (rows.length < 100 || Date.parse(rows.at(-1).timestamp) < job.created - 60_000) break;
      before = rows.at(-1).id;
    }
    return null;
  }

  return {
    destination, deliver, find, openDM, sendDM,
    async reportPublicBug(fields) {
      let response;
      try {
        response = await publicBugFetch(`${githubOrigin}/repos/${publicBugRepo}/issues`, {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
          headers: {
            Authorization: `Bearer ${env.GITHUB_PUBLIC_BUG_TOKEN}`,
            Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28",
            "Content-Type": "application/json",
          },
          body: JSON.stringify(publicBugIssue(fields)),
        });
      } catch {
        throw new RemoteError("uncertain", "Esito GitHub senza conferma.");
      }
      if (response.status === 429 || response.status >= 500) {
        throw new RemoteError("uncertain", "Esito GitHub senza conferma.");
      }
      if (response.status !== 201) throw new RemoteError("failed", "GitHub non ha accettato la segnalazione.");
      let result;
      try { result = await response.json(); }
      catch { throw new RemoteError("uncertain", "Risposta GitHub non leggibile."); }
      const expectedPrefix = `https://github.com/${publicBugRepo}/issues/`;
      if (!Number.isInteger(result?.number) || result.number < 1 ||
          typeof result.html_url !== "string" || !result.html_url.startsWith(expectedPrefix) ||
          !/^https:\/\/github\.com\/gatto178-studio\/gattolandia-community\/issues\/[1-9]\d*$/.test(result.html_url)) {
        throw new RemoteError("uncertain", "Risposta GitHub non verificabile.");
      }
      return { issue: result.html_url, number: result.number };
    },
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
      const packaging = jobs.find((job) => job.name === "package");
      const deployment = jobs.find((job) => job.name === "deploy");
      if (matching.status !== "completed") return "running";
      if (packaging?.conclusion !== "success" || deployment?.conclusion !== "success") return "error";
      // Only the authenticated report endpoint can mark a revision Online,
      // after checking the exact snapshot digest stored by the NAS.
      return "unverified";
    },
  };
}

export function simulation(db, hooks = {}) {
  const key = (job) => `${job.submission}:${job.target}`;
  const simulated = (id) => db.get("SELECT result FROM simulated WHERE key=?", id);
  const save = (id, value) => db.run("INSERT OR IGNORE INTO simulated VALUES(?,?)", id, JSON.stringify(value));
  let publicBugNumber = 0;
  let issueNumber = 0;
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
      const result = job.target === "issue" ?
        (await hooks.issue?.(job) || `https://github.com/gatto178-studio/gattolandia/issues/${++issueNumber}`) :
        `finto-${job.submission}-${job.target}`;
      const content = job.target === "issue" ? issueFor(job) : messageFor(job);
      await save(key(job), { result, content });
      await hooks.afterDelivery?.(job);
      return result;
    },
    async reportPublicBug(fields) {
      await hooks.beforePublicBug?.({ fields });
      const result = await hooks.publicBug?.({ ...fields }) || {
        number: ++publicBugNumber,
        issue: `https://github.com/${publicBugRepo}/issues/${publicBugNumber}`,
      };
      await hooks.afterPublicBug?.({ result });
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
