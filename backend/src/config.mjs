import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { parse } from "yaml";

export const localActors = Object.freeze({
  owner: "100000000000000001",
  editor: "100000000000000002",
  other: "100000000000000003",
  subscriber: "100000000000000004",
  blocked: "100000000000000005",
});
export const publicOrigin = "https://gattolandia.gattogamer178.it";
export const apiOrigin = "https://api-gattolandia.gattogamer178.it";
export const publicBugRepo = "gatto178-studio/gattolandia-community";
export const privateSuggestionRepo = "gatto178-studio/gattolandia";
export const refPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const snowflake = /^[1-9][0-9]{16,19}$/;
const repository = /^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/;
const positiveDays = (value) => Number.isInteger(value) && value >= 1 && value <= 365;

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function localConfig(overrides = {}) {
  const port = Number(process.env.GATTO_PORT || 8780);
  return {
    local: true, host: "127.0.0.1", port,
    api: `http://127.0.0.1:${port}`,
    origins: [`http://127.0.0.1:${port}`, "http://127.0.0.1:8000"],
    data: resolve(process.env.GATTO_LOCAL_DATA || "data/local"), secret: randomBytes(32).toString("hex"),
    owner: localActors.owner, editors: [localActors.editor],
    collect: true, bugReports: true, publish: true, pagesReady: true, publicationError: "",
    pagesStorage: { endpoint: "https://storage.example.invalid", bucket: "gattolandia-test", region: "auto", prefix: "pages" },
    newsletter: true, oauth: false, gatewayPresence: false, retentionDays: 7, noticeRetentionDays: 7,
    tick: 250, ...overrides,
  };
}

export function formEnabled(config, kind) {
  if (kind === "bug") return config.bugReports === true;
  return config.collect === true && config.formKinds?.[kind] !== false;
}

export async function configuration(local) {
  if (local) return localConfig();
  const env = process.env;
  const config = parse(await readFile(env.GATTO_CONFIG || "config.yml", "utf8"), {
    uniqueKeys: true, maxAliasCount: 0,
  });
  const ids = config.discord ?? {};
  const github = config.github ?? {};
  const privacy = config.privacy ?? {};
  const integrations = config.integrations ?? {};
  const pagesStorage = config.pagesStorage ?? {};
  if (!snowflake.test(ids.owner) || typeof ids.owner !== "string" ||
      !Array.isArray(ids.editors) ||
      !ids.editors.every((id) => typeof id === "string" && snowflake.test(id))) {
    throw new Error("Configura owner ed editor con ID Discord numerici tra virgolette.");
  }
  if (typeof env.GATTO_SECRET !== "string" || !/^[a-f0-9]{64,}$/i.test(env.GATTO_SECRET)) {
    throw new Error("Configura GATTO_SECRET con almeno 32 byte esadecimali.");
  }
  const oauth = integrations.oauth === true;
  const formKinds = {
    application: integrations.applications !== false,
    suggestion: integrations.suggestions !== false,
  };
  if (["applications", "suggestions"].some((key) => integrations[key] !== undefined && typeof integrations[key] !== "boolean")) {
    throw new Error("I flag applications e suggestions devono essere booleani.");
  }
  const collect = integrations.forms === true && Object.values(formKinds).some(Boolean);
  const bugReports = integrations.bugReports === true;
  const publish = integrations.pages === true;
  const newsletter = integrations.newsletter === true;
  const gatewayPresence = integrations.gatewayPresence === true;
  if (integrations.gatewayPresence !== undefined && typeof integrations.gatewayPresence !== "boolean") {
    throw new Error("Il flag gatewayPresence deve essere booleano.");
  }
  if (gatewayPresence && !env.DISCORD_BOT_TOKEN) throw new Error("Per la presenza Gateway serve DISCORD_BOT_TOKEN.");
  if (newsletter && (!oauth || !env.DISCORD_BOT_TOKEN || !positiveDays(privacy.noticeRetentionDays))) {
    throw new Error("Per gli annunci servono accesso Discord, bot e conservazione confermata per gli esiti.");
  }
  if (oauth && (!snowflake.test(env.DISCORD_CLIENT_ID) || !env.DISCORD_CLIENT_SECRET)) {
    throw new Error("Credenziali OAuth mancanti.");
  }
  if ((collect || newsletter || bugReports) && (privacy.confirmed !== true || typeof privacy.controller !== "string" ||
      !privacy.controller.trim() || typeof privacy.retentionNotice !== "string" ||
      !privacy.retentionNotice.trim() || !positiveDays(privacy.retentionDays))) {
    throw new Error("Completa e conferma l’informativa prima di attivare i moduli.");
  }
  const validId = (id) => typeof id === "string" && snowflake.test(id);
  if (collect && (!validId(ids.guild) || !env.DISCORD_BOT_TOKEN ||
      (formKinds.application && (!validId(ids.applications) || !validId(ids.dmRecipient))) ||
      (formKinds.suggestion && (!validId(ids.suggestions) || !repository.test(github.issuesRepo) ||
        github.issuesRepo.toLowerCase() !== privateSuggestionRepo || !env.GITHUB_ISSUES_TOKEN)) ||
      (formKinds.application && formKinds.suggestion && ids.applications === ids.suggestions))) {
    throw new Error("Configurazione separata di Discord e della repo issue mancante o non valida.");
  }
  if (bugReports && (privacy.publicBugConfirmed !== true || !env.GITHUB_PUBLIC_BUG_TOKEN ||
      [env.GITHUB_ISSUES_TOKEN, env.GITHUB_PAGES_TOKEN].includes(env.GITHUB_PUBLIC_BUG_TOKEN))) {
    throw new Error("Conferma l’inoltro pubblico e configura un token dedicato alle issue della vetrina.");
  }
  const pagesStorageValid = typeof pagesStorage.endpoint === "string" &&
    /^https:\/\/[A-Za-z0-9.-]+(?::[0-9]+)?\/?$/.test(pagesStorage.endpoint) &&
    typeof pagesStorage.bucket === "string" && /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(pagesStorage.bucket) &&
    typeof pagesStorage.region === "string" && /^[a-z0-9-]{1,32}$/.test(pagesStorage.region) &&
    typeof pagesStorage.prefix === "string" && /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(pagesStorage.prefix);
  const pagesStorageCredentials = typeof env.PAGES_S3_WRITE_ACCESS_KEY_ID === "string" && !!env.PAGES_S3_WRITE_ACCESS_KEY_ID &&
    typeof env.PAGES_S3_WRITE_SECRET_ACCESS_KEY === "string" && !!env.PAGES_S3_WRITE_SECRET_ACCESS_KEY;
  const pagesGithubReady = github.pagesRepo === "gatto178-studio/gattolandia-community" && !!github.pagesRef && !!env.GITHUB_PAGES_TOKEN;
  const pagesReady = publish && oauth && pagesGithubReady && pagesStorageValid && pagesStorageCredentials;
  const publicationError = !publish ? "Pubblicazione non abilitata nella configurazione." :
    !oauth ? "Completa prima l’accesso owner allo Studio." :
      !pagesGithubReady ? "Configura repo, ref e token Actions di GitHub Pages." :
        !pagesStorageValid ? "Completa endpoint, bucket, regione e prefisso dello storage privato Pages." :
          !pagesStorageCredentials ? "Configura le credenziali di scrittura dello storage privato Pages." : "";
  return {
    local: false, host: "0.0.0.0", port: 8780, api: apiOrigin, origins: [publicOrigin],
    owner: ids.owner, editors: ids.editors, ids, github,
    data: resolve(env.GATTO_DATA || "data/service"), secret: env.GATTO_SECRET,
    privacy, retentionDays: privacy.retentionDays || 7, noticeRetentionDays: privacy.noticeRetentionDays, oauth, collect, formKinds, bugReports,
    publish, pagesReady, publicationError, pagesStorage, newsletter, gatewayPresence,
    tick: 2500, env,
    trustTunnel: config.trustTunnel === true,
  };
}
