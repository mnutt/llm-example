const crypto = require("crypto");
const fs = require("fs/promises");
const http = require("http");
const https = require("https");
const path = require("path");

const PORT = Number(process.env.PORT || 8000);
const DATA_DIR = process.env.APP_DATA_DIR || "/var/chatgpt-like";
const STATE_PATH = path.join(DATA_DIR, "state.json");
const PUBLIC_DIR = path.join(process.cwd(), "public");
const PUBLIC_ROOT = `${path.resolve(PUBLIC_DIR)}${path.sep}`;
const LLM_CANONICAL_URL = "https://sandstorm.io/llm-conversation-api/v1alpha1";
const LLM_POWERBOX_DESCRIPTOR =
  "EBBQAQEAABEBF1EEAQH/x80lxnnjecgAQAMxCZoBAAH/aHR0cHM6Ly8Fc2FuZHN0b3JtLmlvL2xsbS1jb252ZXJzYXRpb24tYXBpL3YxYWxwaANhMQ==";

const DEFAULT_STATE = {
  capability: {
    token: "",
    connectedAt: "",
    saveLabel: "LLM conversation API"
  },
  chat: {
    model: "gpt-4.1-mini",
    systemPrompt: "You are a concise assistant."
  }
};

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body)
  });
  res.end(body);
}

function sendText(res, status, text) {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(text);
}

async function readRequestJson(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

async function ensureDataDir() {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

async function loadState() {
  await ensureDataDir();
  try {
    const raw = await fs.readFile(STATE_PATH, "utf8");
    const stored = JSON.parse(raw);
    return {
      ...DEFAULT_STATE,
      ...stored,
      capability: { ...DEFAULT_STATE.capability, ...(stored.capability || {}) },
      chat: { ...DEFAULT_STATE.chat, ...(stored.chat || {}) }
    };
  } catch (error) {
    if (error.code === "ENOENT") {
      return DEFAULT_STATE;
    }
    throw error;
  }
}

async function saveState(state) {
  await ensureDataDir();
  await fs.writeFile(STATE_PATH, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

function publicState(state) {
  return {
    capability: {
      connected: Boolean(state.capability.token),
      connectedAt: state.capability.connectedAt,
      saveLabel: state.capability.saveLabel
    },
    chat: state.chat
  };
}

function bridgeRequest({ method, targetUrl, headers = {}, body = "" }) {
  const proxy = process.env.HTTP_PROXY || process.env.http_proxy;
  const target = new URL(targetUrl);
  const requestHeaders = { ...headers };
  let requestOptions = {
    method,
    headers: requestHeaders
  };

  if (proxy) {
    const proxyUrl = new URL(proxy);
    requestHeaders.host = target.host;
    const proxyIsHttps = proxyUrl.protocol === "https:";
    requestOptions = {
      protocol: proxyUrl.protocol,
      hostname: proxyUrl.hostname,
      port: proxyUrl.port || (proxyIsHttps ? 443 : 80),
      method,
      path: targetUrl,
      headers: requestHeaders,
      transport: proxyIsHttps ? https : http
    };
  } else {
    const targetIsHttps = target.protocol === "https:";
    requestOptions = {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || (targetIsHttps ? 443 : 80),
      method,
      path: `${target.pathname}${target.search}`,
      headers: requestHeaders,
      transport: targetIsHttps ? https : http
    };
  }

  return new Promise((resolve, reject) => {
    const { transport, ...options } = requestOptions;
    const req = transport.request(options, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        resolve({
          status: res.statusCode || 500,
          headers: res.headers,
          body: Buffer.concat(chunks).toString("utf8")
        });
      });
    });
    req.on("error", reject);
    if (body) {
      req.write(body);
    }
    req.end();
  });
}

async function claimCapability(req, payload) {
  const sessionId = req.headers["x-sandstorm-session-id"];
  if (!sessionId) {
    throw new Error("Missing X-Sandstorm-Session-Id header.");
  }

  const response = await bridgeRequest({
    method: "POST",
    targetUrl: `http://http-bridge/session/${sessionId}/claim`,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      requestToken: payload.requestToken,
      requiredPermissions: [],
      label: {
        defaultText: payload.saveLabel || DEFAULT_STATE.capability.saveLabel
      }
    })
  });

  let claim = {};
  try {
    claim = response.body ? JSON.parse(response.body) : {};
  } catch (_error) {
    claim = { raw: response.body };
  }
  if (response.status < 200 || response.status >= 300) {
    throw new Error(claim.message || response.body || `Claim failed with HTTP ${response.status}.`);
  }
  if (!claim.cap) {
    throw new Error("Powerbox claim did not return a capability token.");
  }
  return claim.cap;
}

async function callLlmCapability(state, payload) {
  if (!state.capability.token) {
    const error = new Error("Connect an LLM API capability first.");
    error.status = 412;
    throw error;
  }

  const requestBody = JSON.stringify(payload);
  const requestHeaders = {
    authorization: `Bearer ${state.capability.token}`,
    "content-type": "application/json"
  };
  const response = await bridgeRequest({
    method: "POST",
    targetUrl: "http://http-bridge/v1/chat/completions",
    headers: requestHeaders,
    body: requestBody
  });

  let parsed = null;
  try {
    parsed = response.body ? JSON.parse(response.body) : null;
  } catch (_error) {
    parsed = { raw: response.body };
  }

  if (response.status < 200 || response.status >= 300) {
    const error = new Error(parsed?.message || parsed?.error?.message || response.body || "LLM request failed.");
    error.status = response.status;
    error.payload = parsed;
    throw error;
  }
  return parsed;
}

async function serveStatic(req, res) {
  const url = new URL(req.url, "http://local");
  const pathname = url.pathname === "/" ? "/index.html" : url.pathname;
  const filePath = path.resolve(path.join(PUBLIC_DIR, pathname));
  if (!filePath.startsWith(PUBLIC_ROOT)) {
    sendText(res, 403, "Forbidden");
    return;
  }

  try {
    const body = await fs.readFile(filePath);
    const ext = path.extname(filePath);
    const types = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "application/javascript; charset=utf-8"
    };
    res.writeHead(200, { "content-type": types[ext] || "application/octet-stream" });
    res.end(body);
  } catch (error) {
    if (error.code === "ENOENT") {
      sendText(res, 404, "Not found");
      return;
    }
    throw error;
  }
}

async function route(req, res) {
  const url = new URL(req.url, "http://local");

  if (req.method === "GET" && url.pathname === "/api/bootstrap") {
    const state = await loadState();
    sendJson(res, 200, {
      canonicalUrl: LLM_CANONICAL_URL,
      powerboxDescriptor: LLM_POWERBOX_DESCRIPTOR,
      state: publicState(state)
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/claim") {
    const payload = await readRequestJson(req);
    const state = await loadState();
    const token = await claimCapability(req, payload);
    const next = {
      ...state,
      capability: {
        ...state.capability,
        token,
        connectedAt: new Date().toISOString(),
        saveLabel: payload.saveLabel || state.capability.saveLabel
      }
    };
    await saveState(next);
    sendJson(res, 200, { ok: true, state: publicState(next) });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/disconnect") {
    const state = await loadState();
    const next = {
      ...state,
      capability: { ...state.capability, token: "", connectedAt: "" }
    };
    await saveState(next);
    sendJson(res, 200, { ok: true, state: publicState(next) });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/settings") {
    const payload = await readRequestJson(req);
    const state = await loadState();
    const next = {
      ...state,
      chat: {
        model: String(payload.model || state.chat.model || "").trim() || DEFAULT_STATE.chat.model,
        systemPrompt: String(payload.systemPrompt || "")
      }
    };
    await saveState(next);
    sendJson(res, 200, { ok: true, state: publicState(next) });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/chat") {
    const payload = await readRequestJson(req);
    const state = await loadState();
    const userMessage = String(payload.message || "").trim();
    if (!userMessage) {
      sendJson(res, 400, { error: "empty_message", message: "Message is required." });
      return;
    }

    const messages = [];
    if (state.chat.systemPrompt.trim()) {
      messages.push({ role: "system", content: state.chat.systemPrompt });
    }
    for (const item of Array.isArray(payload.history) ? payload.history : []) {
      if (item && (item.role === "user" || item.role === "assistant") && typeof item.content === "string") {
        messages.push({ role: item.role, content: item.content });
      }
    }
    messages.push({ role: "user", content: userMessage });

    const result = await callLlmCapability(state, {
      model: payload.model || state.chat.model,
      messages
    });
    sendJson(res, 200, {
      id: crypto.randomUUID(),
      result,
      message: result?.choices?.[0]?.message?.content || ""
    });
    return;
  }

  if (req.method === "GET") {
    await serveStatic(req, res);
    return;
  }

  sendText(res, 405, "Method not allowed");
}

const server = http.createServer((req, res) => {
  route(req, res).catch((error) => {
    console.error(error);
    sendJson(res, error.status || 500, {
      error: "request_failed",
      message: error.message,
      details: error.payload
    });
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`chatgpt-like Sandstorm app listening on ${PORT}`);
});
