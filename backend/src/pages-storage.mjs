import { createHash, createHmac } from "node:crypto";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const hmac = (key, value) => createHmac("sha256", key).update(value).digest();
const encodePath = (value) => value.split("/").map(encodeURIComponent).join("/");

export function pagesObjectKey(storage, revision) {
  return `${storage.prefix.replace(/\/$/, "")}/${revision}.zip`;
}

export function signedObjectRequest({ method, endpoint, bucket, region, key, accessKey, secretKey, body = Buffer.alloc(0), now = new Date() }) {
  const base = new URL(endpoint);
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
    throw new Error("Endpoint storage Pages non valido.");
  }
  const url = new URL(`/${encodePath(bucket)}/${encodePath(key)}`, base);
  const payloadHash = sha256(body);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8);
  const headers = {
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  if (method === "PUT") {
    headers["content-type"] = "application/zip";
    headers["if-none-match"] = "*";
    headers["x-amz-meta-sha256"] = payloadHash;
  }
  const canonicalMap = { host: url.host.toLowerCase(), ...headers };
  const signedHeaders = Object.keys(canonicalMap).sort().join(";");
  const canonicalHeaders = Object.keys(canonicalMap).sort().map((name) => `${name}:${canonicalMap[name].trim()}\n`).join("");
  const canonical = [method, url.pathname, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = `${date}/${region}/s3/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join("\n");
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${secretKey}`, date), region), "s3"), "aws4_request");
  const signature = createHmac("sha256", signingKey).update(stringToSign).digest("hex");
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return { url, headers, body: method === "PUT" ? body : undefined };
}

export async function uploadPagesSnapshot(config, release, archive, fetchImpl = fetch) {
  if (!Buffer.isBuffer(archive) || archive.length === 0 || sha256(archive) !== release.digest) {
    throw new Error("Lo snapshot locale non corrisponde al digest della revisione.");
  }
  const request = signedObjectRequest({ method: "PUT", ...config.pagesStorage,
    key: pagesObjectKey(config.pagesStorage, release.id), accessKey: config.env.PAGES_S3_WRITE_ACCESS_KEY_ID,
    secretKey: config.env.PAGES_S3_WRITE_SECRET_ACCESS_KEY, body: archive });
  let response;
  try {
    response = await fetchImpl(request.url, { method: "PUT", redirect: "error", signal: AbortSignal.timeout(30000),
      headers: request.headers, body: request.body });
  } catch {
    const error = new Error("Storage privato Pages non raggiungibile.");
    error.retryable = true;
    throw error;
  }
  if (response.ok) return pagesObjectKey(config.pagesStorage, release.id);
  // A retry after restart may find the immutable revision key already uploaded.
  // The runner still gates deploy on matching the expected archive digest.
  if (response.status === 412) return pagesObjectKey(config.pagesStorage, release.id);
  if (response.status === 429 || response.status >= 500) {
    const error = new Error(`Storage privato Pages: HTTP ${response.status}.`);
    error.retryable = true;
    throw error;
  }
  throw new Error(`Storage privato Pages: HTTP ${response.status}.`);
}

export async function deletePagesSnapshot(config, revision, fetchImpl = fetch) {
  const request = signedObjectRequest({ method: "DELETE", ...config.pagesStorage,
    key: pagesObjectKey(config.pagesStorage, revision), accessKey: config.env.PAGES_S3_WRITE_ACCESS_KEY_ID,
    secretKey: config.env.PAGES_S3_WRITE_SECRET_ACCESS_KEY });
  let response;
  try {
    response = await fetchImpl(request.url, { method: "DELETE", redirect: "error", signal: AbortSignal.timeout(15000),
      headers: request.headers });
  } catch {
    const error = new Error("Rimozione ZIP Pages non raggiungibile.");
    error.retryable = true;
    throw error;
  }
  if (response.ok || response.status === 404) return;
  if (response.status === 429 || response.status >= 500) {
    const error = new Error(`Storage privato Pages: HTTP ${response.status}.`);
    error.retryable = true;
    throw error;
  }
  throw new Error(`Storage privato Pages: HTTP ${response.status}.`);
}
