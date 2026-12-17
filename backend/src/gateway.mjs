const gatewayUrl = "wss://gateway.discord.gg/?v=10&encoding=json";
const permanentCloseCodes = new Set([4004, 4010, 4011, 4012, 4013, 4014]);

export function createGatewayPresence(config, {
  WebSocketClass = globalThis.WebSocket,
  reconnectMinMs = 1000,
  reconnectMaxMs = 30000,
  random = Math.random,
} = {}) {
  if (config.local || !config.gatewayPresence) return { async close() {} };
  if (typeof WebSocketClass !== "function" || !config.env?.DISCORD_BOT_TOKEN) {
    console.error("Discord Gateway presenza disattivata: WebSocket o token non disponibile.");
    return { async close() {} };
  }

  let stopped = false;
  let socket;
  let reconnectTimer;
  let heartbeatTimer;
  let heartbeatAck = true;
  let sequence = null;
  let sessionId = null;
  let resumeUrl = "";
  let retryMs = reconnectMinMs;

  const clearHeartbeat = () => {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = undefined;
    heartbeatAck = true;
  };

  function schedule(delay = retryMs) {
    if (stopped || reconnectTimer) return;
    const jittered = Math.min(reconnectMaxMs, Math.max(reconnectMinMs, delay + Math.floor(random() * Math.min(delay, 1000))));
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      connect();
    }, jittered);
    reconnectTimer.unref?.();
  }

  function connect() {
    if (stopped || socket) return;
    let current;
    try { current = new WebSocketClass(sessionId && resumeUrl ? resumeUrl : gatewayUrl); }
    catch {
      schedule();
      retryMs = Math.min(reconnectMaxMs, retryMs * 2);
      return;
    }
    socket = current;
    const send = (packet) => {
      if (socket === current && current.readyState === WebSocketClass.OPEN) current.send(JSON.stringify(packet));
    };
    current.addEventListener("open", () => {});
    current.addEventListener("message", (event) => {
      if (socket !== current) return;
      let packet;
      try { packet = JSON.parse(typeof event.data === "string" ? event.data : String(event.data)); }
      catch { current.close(4000, "invalid gateway payload"); return; }
      if (packet.s !== null && packet.s !== undefined) sequence = packet.s;
      if (packet.op === 10) {
        const interval = Number(packet.d?.heartbeat_interval);
        if (!Number.isFinite(interval) || interval < 1000 || interval > 120000) {
          current.close(4000, "invalid heartbeat interval");
          return;
        }
        clearHeartbeat();
        heartbeatTimer = setInterval(() => {
          if (!heartbeatAck) {
            current.close(4000, "heartbeat timeout");
            return;
          }
          heartbeatAck = false;
          send({ op: 1, d: sequence });
        }, interval);
        heartbeatTimer.unref?.();
        if (sessionId && resumeUrl) {
          send({ op: 6, d: { token: config.env.DISCORD_BOT_TOKEN, session_id: sessionId, seq: sequence } });
        } else {
          send({ op: 2, d: {
            token: config.env.DISCORD_BOT_TOKEN,
            intents: 0,
            properties: { os: process.platform, browser: "Gattolandia NAS", device: "Gattolandia NAS" },
          } });
        }
      } else if (packet.op === 11) {
        heartbeatAck = true;
      } else if (packet.op === 7) {
        current.close(4000, "gateway reconnect requested");
      } else if (packet.op === 9) {
        if (!packet.d) { sessionId = null; resumeUrl = ""; sequence = null; }
        current.close(4000, "gateway session invalidated");
        if (!packet.d) schedule(1000 + Math.floor(random() * 4000));
      } else if (packet.op === 0 && packet.t === "READY") {
        sessionId = packet.d?.session_id || null;
        resumeUrl = packet.d?.resume_gateway_url || "";
        retryMs = reconnectMinMs;
        send({ op: 3, d: { since: null, activities: [], status: "online", afk: false } });
        console.info("Discord Gateway presenza online.");
      } else if (packet.op === 0 && packet.t === "RESUMED") {
        retryMs = reconnectMinMs;
        send({ op: 3, d: { since: null, activities: [], status: "online", afk: false } });
      }
    });
    current.addEventListener("error", () => {
      if (socket === current) console.warn("Discord Gateway non disponibile; HTTP e coda restano attivi.");
    });
    current.addEventListener("close", (event) => {
      clearHeartbeat();
      if (socket !== current) return;
      socket = undefined;
      if (event.code === 4007 || event.code === 4009) {
        sessionId = null;
        resumeUrl = "";
        sequence = null;
      }
      if (permanentCloseCodes.has(event.code)) {
        console.error(`Discord Gateway chiuso definitivamente (codice ${event.code}); invii HTTP restano attivi.`);
        return;
      }
      schedule();
      retryMs = Math.min(reconnectMaxMs, retryMs * 2);
    });
  }

  connect();
  return {
    async close() {
      stopped = true;
      clearHeartbeat();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
      const current = socket;
      socket = undefined;
      if (!current || current.readyState >= WebSocketClass.CLOSING) return;
      const closed = new Promise((resolve) => current.addEventListener("close", resolve, { once: true }));
      try { current.close(1000, "service shutdown"); } catch { /* Already closed. */ }
      await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 300))]);
    },
  };
}
