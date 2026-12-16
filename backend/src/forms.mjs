import { randomUUID } from "node:crypto";
import { formEnabled, HttpError, publicOrigin, refPattern } from "./config.mjs";
import { hash, sign, equal, consumeLimit } from "./security.mjs";
import { run } from "./db.mjs";

const day = 86_400_000;
const targets = { application: ["discord", "dm"], suggestion: ["discord", "issue"], bug: ["public-issue"] };
const allowed = {
  application: ["discord", "github", "age", "interest", "interestOther", "agent", "agentOther", "motivation"],
  suggestion: ["title", "text", "nickname"],
  bug: ["page", "problem", "expected", "steps", "device", "os", "browser", "visual", "publicAcknowledged"],
};

function field(value, min, max, label) {
  if (typeof value !== "string" || value.length > max * 2) throw new HttpError(400, `${label}: valore non valido.`);
  const normalized = value.normalize("NFKC")
    .replace(/[\p{Cf}\p{Cc}]/gu, (char) => char === "\n" ? "\n" : " ")
    .replace(/(?:https?:\/\/|www\.|discord\.gg\/|mailto:)\S+/gi, "[link rimosso]")
    .replace(/\b[^\s@]+@[^\s@]+\.[a-z]{2,}\b/gi, "[recapito rimosso]")
    .replace(/<[^>\n]{1,250}>|@[\p{L}\p{N}_.-]+/gu, "")
    .replace(/[<>`]/g, "")
    .trim();
  if (normalized.length < min || normalized.length > max) throw new HttpError(400, `${label}: usa da ${min} a ${max} caratteri.`);
  return normalized;
}

const interestChoices = new Set(["Sviluppo Minecraft", "Sviluppo web", "Costruzioni", "Grafica", "Test", "Documentazione", "Altro"]);
const agentChoices = new Set(["Codex (ChatGPT / OpenAI)", "Claude Code (Anthropic)", "Antigravity (Google / Gemini)", "Qwen", "DeepSeek", "Altro"]);

function choice(value, other, options, label) {
  if (!options.has(value)) throw new HttpError(400, `${label}: scegli un’opzione del menu.`);
  if (value === "Altro") return `Altro · ${field(other, 2, 55, label)}`;
  if (other !== "") throw new HttpError(400, `${label}: il campo Altro richiede la voce Altro.`);
  return value;
}

const sitePaths = new Set(["/", "/index.html", "/mondo.html", "/roadmap.html", "/segui.html",
  "/collabora.html", "/chi-siamo.html", "/diario.html", "/galleria.html", "/privacy.html"]);

function bugText(value, min, max, label) {
  const clean = field(value, min, max, label);
  if (clean !== value.normalize("NFKC").trim() ||
      /[@]|\b(?:https?:|www\.|file:|mailto:|gh[pousr]_|github_pat_|bearer\s)|(?:\d[ .()+-]*){9,}/i.test(clean)) {
    throw new HttpError(400, `${label}: rimuovi link, menzioni, recapiti e codici privati.`);
  }
  return clean;
}

function publicBug(data) {
  if (data.publicAcknowledged !== true) throw new HttpError(400, "Conferma di aver letto l’avviso sulla pubblicazione.");
  if (typeof data.page !== "string" || data.page.length > 200) throw new HttpError(400, "Indica una pagina della vetrina.");
  const page = URL.parse(data.page.trim(), publicOrigin);
  if (!page || page.origin !== publicOrigin || page.username || page.password || page.search || page.hash ||
      (!sitePaths.has(page.pathname) && !/^\/diario\/[a-z0-9]+(?:-[a-z0-9]+)*\.html$/.test(page.pathname))) {
    throw new HttpError(400, "Usa il percorso pubblico della vetrina senza parametri o frammenti.");
  }
  return {
    page: page.pathname,
    problem: bugText(data.problem, 10, 500, "Problema"),
    expected: bugText(data.expected, 5, 350, "Risultato atteso"),
    steps: bugText(data.steps, 10, 850, "Passaggi"),
    device: bugText(data.device, 2, 70, "Dispositivo"),
    os: bugText(data.os, 2, 70, "Sistema operativo"),
    browser: bugText(data.browser, 2, 70, "Browser"),
    visual: bugText(data.visual ?? "", 0, 100, "Riferimento visivo"),
  };
}

function submission(kind, body) {
  const data = body?.fields;
  if (!data || typeof data !== "object" || Array.isArray(data) || Object.keys(data).some((key) => !allowed[kind].includes(key))) {
    throw new HttpError(400, "Campi non validi.");
  }
  if (kind === "bug") return publicBug(data);
  if (kind === "suggestion") {
    return { title: field(data.title, 5, 85, "Titolo").replace(/\n/g, " "),
      text: field(data.text, 15, 1100, "Testo"), nickname: field(data.nickname ?? "", 0, 60, "Nickname") };
  }
  if (data.age !== true ||
      typeof data.discord !== "string" || !/^[a-z0-9_.]{2,32}$/.test(data.discord) || data.discord.includes("..") ||
      typeof data.github !== "string" || !/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(data.github) || data.github.includes("--")) {
    throw new HttpError(400, "Verifica i nomi utente e conferma di avere almeno 14 anni.");
  }
  return {
    discord: data.discord, github: data.github.toLowerCase(), age: true,
    interest: choice(data.interest, data.interestOther ?? "", interestChoices, "Interesse"),
    agent: choice(data.agent, data.agentOther ?? "", agentChoices, "Agente AI"), motivation: field(data.motivation, 15, 750, "Motivazione"),
  };
}

export function mountForms(app, config, db) {
  app.get("/api/public/availability", (req, res) => {
    res.vary("Origin");
    const origin = req.get("Origin") ||
      (config.local && req.get("Sec-Fetch-Site") === "same-origin" ? config.api : "");
    if (!config.origins.includes(origin)) throw new HttpError(403, "Origine non consentita.");
    res.set("Access-Control-Allow-Origin", origin).json({
      simulated: config.local,
      newsletter: config.newsletter === true && (config.local || config.oauth),
      bug: formEnabled(config, "bug"),
      application: formEnabled(config, "application"),
      suggestion: formEnabled(config, "suggestion"),
    });
  });
  const path = "/api/forms/:kind";
  app.use(path, (req, res, next) => {
    const requested = req.get("Origin");
    // Browsers omit Origin on same-origin GET requests. Only the loopback profile
    // serves both the public pages and the API on the same origin.
    const sameOriginChallenge = config.local && req.method === "GET" && req.get("Sec-Fetch-Site") === "same-origin";
    req.formOrigin = requested || (sameOriginChallenge ? config.api : "");
    if (!config.origins.includes(req.formOrigin)) throw new HttpError(403, "Origine non consentita.");
    res.vary("Origin").set("Access-Control-Allow-Origin", req.formOrigin);
    res.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.set("Access-Control-Allow-Headers", "Content-Type, Idempotency-Key");
    if (req.method === "OPTIONS") return res.sendStatus(204);
    if (!Object.hasOwn(targets, req.params.kind)) throw new HttpError(404, "Modulo sconosciuto.");
    if (!formEnabled(config, req.params.kind)) throw new HttpError(503, "Il modulo non è ancora attivo.");
    next();
  });
  const fingerprint = (req) => sign(config.secret, `form:${Math.floor(Date.now() / day)}:${req.clientIP}`);
  const binding = (req, time, nonce) => sign(config.secret, `${req.params.kind}:${req.formOrigin}:${req.clientIP}:${time}:${nonce}`);

  app.get(path, async (req, res) => {
    await consumeLimit(db, "challenge:" + fingerprint(req), 900000, 30);
    const now = Date.now();
    const nonce = randomUUID();
    res.json({ challenge: `${now}.${nonce}.${binding(req, now, nonce)}`, simulated: config.local });
  });

  app.post(path, async (req, res) => {
    const key = req.get("Idempotency-Key");
    if (!refPattern.test(key || "")) throw new HttpError(400, "Riferimento di invio non valido.");
    const kind = req.params.kind;
    if (req.body?.website !== "") throw new HttpError(400, "Invio respinto dai controlli antispam.");
    const fields = submission(kind, req.body);
    const needsReview = kind === "bug" && Boolean(fields.visual);
    const payload = JSON.stringify(fields);
    const digest = sign(config.secret, hash(payload));
    const actorKey = sign(config.secret, `idempotency:${req.clientIP}:${kind}:${key}`);
    const prior = await db.get("SELECT id, digest FROM submissions WHERE idem=?", actorKey);
    if (prior) {
      if (!equal(prior.digest, digest)) throw new HttpError(409, "Il riferimento è già associato a un altro invio.");
      return res.status(202).json({ reference: prior.id, simulated: config.local });
    }
    await consumeLimit(db, `submit:${kind}:${fingerprint(req)}`, 900000, 6);
    const [time, nonce, signature] = typeof req.body.challenge === "string" ? req.body.challenge.split(".") : [];
    const age = Date.now() - Number(time);
    if (!refPattern.test(nonce || "") || !(age >= 1100 && age <= 20 * 60_000) ||
        !equal(signature, binding(req, time, nonce))) {
      throw new HttpError(400, "Verifica antispam scaduta o invio troppo rapido. Riprova.");
    }

    const now = Date.now();
    const id = randomUUID();
    const challengeKey = "used:" + hash(nonce);
    const [consumed, inserted] = await db.batch([
      run("INSERT OR IGNORE INTO rates VALUES(?,1,?)", challengeKey, now + 20 * 60_000),
      run(`INSERT INTO submissions SELECT ?,?,?,?,?,?
        WHERE changes()=1 AND NOT EXISTS (
          SELECT 1 FROM submissions WHERE kind=? AND digest=? AND created>?
        ) ON CONFLICT(idem) DO NOTHING`, id, kind, payload, digest, actorKey, now, kind, digest, now - day),
      ...targets[kind].map((target) => run(
        "INSERT INTO deliveries(submission,target,next,state) SELECT id,?,?,? FROM submissions WHERE id=?",
        target, now, needsReview ? "review" : "queued", id)),
    ]);
    if (!inserted.changes) {
      const current = await db.get(`SELECT id, digest FROM submissions
        WHERE idem=? OR (kind=? AND digest=? AND created>?) ORDER BY idem=? DESC LIMIT 1`,
        actorKey, kind, digest, now - day, actorKey);
      if (current && equal(current.digest, digest)) return res.status(202).json({ reference: current.id, simulated: config.local });
      throw new HttpError(consumed.changes ? 409 : 400, "Invio duplicato o verifica già utilizzata.");
    }
    res.status(202).json({ reference: id, simulated: config.local });
  });
}
