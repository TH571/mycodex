const http = require("http");
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const { URL } = require("url");
const { spawn } = require("child_process");

const PORT = process.env.PORT || 3010;
const HOST = process.env.HOST || "127.0.0.1";
const PUBLIC_DIR = path.join(__dirname, "public");
const WORKSPACE_ROOT = __dirname;
const MAX_FILE_SIZE = 1024 * 1024;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function sendSseHeaders(res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive"
  });
}

function sendSseEvent(res, event, data) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 4 * 1024 * 1024) {
        reject(new Error("Request body too large."));
        req.destroy();
      }
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function normalizeMessages(messages) {
  return (messages || [])
    .filter((message) => message && message.role && message.content)
    .map((message) => ({
      role: message.role,
      content: String(message.content)
    }));
}

function requirePathInsideWorkspace(targetPath) {
  const safeTarget = path.resolve(WORKSPACE_ROOT, targetPath || ".");
  const relative = path.relative(WORKSPACE_ROOT, safeTarget);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Path must stay inside the workspace.");
  }
  return safeTarget;
}

function isTextFile(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  return [
    ".js",
    ".ts",
    ".tsx",
    ".jsx",
    ".json",
    ".md",
    ".txt",
    ".css",
    ".html",
    ".yml",
    ".yaml",
    ".sh"
  ].includes(extension);
}

function streamTextByChunks(text, onToken) {
  return new Promise(async (resolve) => {
    const chunks = String(text || "").match(/.{1,60}/g) || [""];
    for (const chunk of chunks) {
      onToken(chunk);
      await delay(18);
    }
    resolve();
  });
}

async function parseJsonResponse(response, label) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error?.message || data.error || `${label} (${response.status})`);
  }
  return data;
}

async function callOpenAICompatible(config) {
  const endpoint = new URL("/chat/completions", config.baseUrl || "https://api.openai.com/v1");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`
    },
    body: JSON.stringify({
      model: config.model,
      temperature: config.temperature,
      messages: config.messages
    })
  });
  const data = await parseJsonResponse(response, "OpenAI-compatible provider error");
  return {
    text: data.choices?.[0]?.message?.content || "",
    raw: data
  };
}

async function streamOpenAICompatible(config, onToken) {
  const endpoint = new URL("/chat/completions", config.baseUrl || "https://api.openai.com/v1");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`
    },
    body: JSON.stringify({
      model: config.model,
      temperature: config.temperature,
      stream: true,
      messages: config.messages
    })
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error?.message || `OpenAI-compatible provider error (${response.status})`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) {
        continue;
      }
      const payload = trimmed.slice(5).trim();
      if (payload === "[DONE]") {
        continue;
      }
      const data = JSON.parse(payload);
      const token = data.choices?.[0]?.delta?.content || "";
      if (token) {
        fullText += token;
        onToken(token);
      }
    }
  }

  return { text: fullText, raw: null };
}

async function callAnthropic(config) {
  const endpoint = new URL("/messages", config.baseUrl || "https://api.anthropic.com/v1");
  const systemMessages = config.messages.filter((message) => message.role === "system");
  const chatMessages = config.messages.filter((message) => message.role !== "system");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": config.apiKey,
      "anthropic-version": "2023-06-01"
    },
    body: JSON.stringify({
      model: config.model,
      temperature: config.temperature,
      system: systemMessages.map((item) => item.content).join("\n\n"),
      messages: chatMessages.map((message) => ({
        role: message.role === "assistant" ? "assistant" : "user",
        content: [{ type: "text", text: message.content }]
      })),
      max_tokens: 4096
    })
  });
  const data = await parseJsonResponse(response, "Anthropic error");
  const text = (data.content || [])
    .filter((item) => item.type === "text")
    .map((item) => item.text)
    .join("\n");
  return { text, raw: data };
}

async function callGemini(config) {
  const endpoint = new URL(
    `/v1beta/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`,
    config.baseUrl || "https://generativelanguage.googleapis.com"
  );
  const systemMessages = config.messages.filter((message) => message.role === "system");
  const chatMessages = config.messages.filter((message) => message.role !== "system");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      systemInstruction: systemMessages.length
        ? { parts: [{ text: systemMessages.map((item) => item.content).join("\n\n") }] }
        : undefined,
      contents: chatMessages.map((message) => ({
        role: message.role === "assistant" ? "model" : "user",
        parts: [{ text: message.content }]
      })),
      generationConfig: {
        temperature: config.temperature
      }
    })
  });
  const data = await parseJsonResponse(response, "Gemini error");
  const text = data.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("\n") || "";
  return { text, raw: data };
}

async function callOllama(config) {
  const endpoint = new URL("/api/chat", config.baseUrl || "http://127.0.0.1:11434");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: config.model,
      stream: false,
      options: {
        temperature: config.temperature
      },
      messages: config.messages
    })
  });
  const data = await parseJsonResponse(response, "Ollama error");
  return {
    text: data.message?.content || "",
    raw: data
  };
}

async function streamOllama(config, onToken) {
  const endpoint = new URL("/api/chat", config.baseUrl || "http://127.0.0.1:11434");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: config.model,
      stream: true,
      options: {
        temperature: config.temperature
      },
      messages: config.messages
    })
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || `Ollama error (${response.status})`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      const data = JSON.parse(trimmed);
      const token = data.message?.content || "";
      if (token) {
        fullText += token;
        onToken(token);
      }
    }
  }

  return { text: fullText, raw: null };
}

function buildConfig(payload) {
  const provider = payload.provider;
  const messages = normalizeMessages(payload.messages);
  if (!provider) {
    throw new Error("Provider is required.");
  }
  if (!payload.model) {
    throw new Error("Model is required.");
  }
  if (!messages.length) {
    throw new Error("At least one message is required.");
  }

  const config = {
    provider,
    model: payload.model,
    apiKey: payload.apiKey || "",
    baseUrl: payload.baseUrl || "",
    temperature: Number.isFinite(Number(payload.temperature)) ? Number(payload.temperature) : 0.4,
    messages
  };

  if (!["ollama"].includes(provider) && !config.apiKey) {
    throw new Error("API key is required for this provider.");
  }

  return config;
}

async function dispatchChat(payload) {
  const config = buildConfig(payload);
  switch (config.provider) {
    case "openai":
    case "openrouter":
    case "deepseek":
      return callOpenAICompatible(config);
    case "anthropic":
      return callAnthropic(config);
    case "gemini":
      return callGemini(config);
    case "ollama":
      return callOllama(config);
    default:
      throw new Error(`Unsupported provider: ${config.provider}`);
  }
}

async function dispatchStream(payload, onToken) {
  const config = buildConfig(payload);
  switch (config.provider) {
    case "openai":
    case "openrouter":
    case "deepseek":
      return streamOpenAICompatible(config, onToken);
    case "ollama":
      return streamOllama(config, onToken);
    case "anthropic":
    case "gemini": {
      const result = await dispatchChat(payload);
      await streamTextByChunks(result.text, onToken);
      return result;
    }
    default:
      throw new Error(`Unsupported provider: ${config.provider}`);
  }
}

async function testProvider(payload) {
  const result = await dispatchChat({
    ...payload,
    messages: [{ role: "user", content: "Reply with: provider-ok" }]
  });
  return {
    ok: true,
    answer: result.text
  };
}

async function runCommand(command, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn("zsh", ["-lc", command], {
      cwd,
      env: { ...process.env, TERM: "dumb" }
    });
    let stdout = "";
    let stderr = "";
    let killed = false;

    const timeout = setTimeout(() => {
      killed = true;
      child.kill("SIGTERM");
    }, 15000);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timeout);
      resolve({
        code: killed ? 124 : code,
        stdout: stdout.slice(0, 30000),
        stderr: stderr.slice(0, 12000)
      });
    });
  });
}

async function toolIndex(payload) {
  const targetDir = requirePathInsideWorkspace(payload.target || ".");
  const result = await runCommand("rg --files", targetDir);
  if (result.code !== 0 && result.stderr) {
    throw new Error(result.stderr.trim() || "Indexing failed.");
  }
  const files = result.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 5000);
  return {
    cwd: path.relative(WORKSPACE_ROOT, targetDir) || ".",
    count: files.length,
    files
  };
}

async function toolSearch(payload) {
  const targetDir = requirePathInsideWorkspace(payload.target || ".");
  const query = String(payload.query || "").trim();
  if (!query) {
    throw new Error("Search query is required.");
  }
  const result = await runCommand(`rg -n --hidden --glob '!.git' ${JSON.stringify(query)}`, targetDir);
  if (result.code !== 0 && !result.stdout) {
    return { matches: [] };
  }
  return {
    matches: result.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 300)
  };
}

async function toolRead(payload) {
  const targetFile = requirePathInsideWorkspace(payload.target);
  const stat = await fsp.stat(targetFile);
  if (stat.size > MAX_FILE_SIZE) {
    throw new Error("File is too large to read in this panel.");
  }
  const content = await fsp.readFile(targetFile, "utf8");
  return {
    target: path.relative(WORKSPACE_ROOT, targetFile),
    size: stat.size,
    content
  };
}

async function toolWrite(payload) {
  const targetFile = requirePathInsideWorkspace(payload.target);
  const content = String(payload.content || "");
  await fsp.mkdir(path.dirname(targetFile), { recursive: true });
  await fsp.writeFile(targetFile, content, "utf8");
  return {
    target: path.relative(WORKSPACE_ROOT, targetFile),
    size: Buffer.byteLength(content)
  };
}

async function toolShell(payload) {
  const cwd = requirePathInsideWorkspace(payload.cwd || ".");
  const command = String(payload.command || "").trim();
  if (!command) {
    throw new Error("Shell command is required.");
  }
  return runCommand(command, cwd);
}

async function toolInspect(payload) {
  const targetPath = requirePathInsideWorkspace(payload.target || ".");
  const stat = await fsp.stat(targetPath);
  if (stat.isDirectory()) {
    const entries = await fsp.readdir(targetPath, { withFileTypes: true });
    return {
      type: "directory",
      target: path.relative(WORKSPACE_ROOT, targetPath) || ".",
      entries: entries.slice(0, 200).map((entry) => ({
        name: entry.name,
        kind: entry.isDirectory() ? "dir" : "file"
      }))
    };
  }

  const preview = isTextFile(targetPath)
    ? await fsp.readFile(targetPath, "utf8")
    : "[binary file omitted]";
  return {
    type: "file",
    target: path.relative(WORKSPACE_ROOT, targetPath),
    preview: preview.slice(0, 4000)
  };
}

async function runTool(payload) {
  switch (payload.tool) {
    case "index":
      return toolIndex(payload);
    case "search":
      return toolSearch(payload);
    case "read":
      return toolRead(payload);
    case "write":
      return toolWrite(payload);
    case "shell":
      return toolShell(payload);
    case "inspect":
      return toolInspect(payload);
    default:
      throw new Error(`Unsupported tool: ${payload.tool}`);
  }
}

function serveStatic(req, res) {
  const parsedUrl = new URL(req.url, `http://${req.headers.host}`);
  const pathname = parsedUrl.pathname === "/" ? "/index.html" : parsedUrl.pathname;
  const targetPath = path.join(PUBLIC_DIR, pathname);
  if (!targetPath.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }
  fs.readFile(targetPath, (error, data) => {
    if (error) {
      sendJson(res, 404, { error: "Not found" });
      return;
    }
    const extension = path.extname(targetPath);
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[extension] || "application/octet-stream"
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://${req.headers.host}`);

    if (req.method === "POST" && parsedUrl.pathname === "/api/chat") {
      const rawBody = await readBody(req);
      const payload = rawBody ? JSON.parse(rawBody) : {};
      const result = await dispatchChat(payload);
      sendJson(res, 200, {
        ok: true,
        answer: result.text,
        usage: result.raw?.usage || null
      });
      return;
    }

    if (req.method === "POST" && parsedUrl.pathname === "/api/chat/stream") {
      const rawBody = await readBody(req);
      const payload = rawBody ? JSON.parse(rawBody) : {};
      sendSseHeaders(res);
      sendSseEvent(res, "status", { value: "started" });
      try {
        const result = await dispatchStream(payload, (token) => {
          sendSseEvent(res, "token", { value: token });
        });
        sendSseEvent(res, "done", { answer: result.text });
      } catch (error) {
        sendSseEvent(res, "error", { error: error.message || "Unknown error" });
      }
      res.end();
      return;
    }

    if (req.method === "POST" && parsedUrl.pathname === "/api/provider/test") {
      const rawBody = await readBody(req);
      const payload = rawBody ? JSON.parse(rawBody) : {};
      const result = await testProvider(payload);
      sendJson(res, 200, result);
      return;
    }

    if (req.method === "POST" && parsedUrl.pathname === "/api/tools/run") {
      const rawBody = await readBody(req);
      const payload = rawBody ? JSON.parse(rawBody) : {};
      const result = await runTool(payload);
      sendJson(res, 200, { ok: true, result });
      return;
    }

    if (req.method === "GET" && parsedUrl.pathname === "/api/health") {
      sendJson(res, 200, {
        ok: true,
        name: "mycodex",
        workspaceRoot: WORKSPACE_ROOT
      });
      return;
    }

    serveStatic(req, res);
  } catch (error) {
    const statusCode = error instanceof SyntaxError ? 400 : 500;
    sendJson(res, statusCode, {
      ok: false,
      error: error.message || "Unknown error"
    });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`mycodex listening on http://${HOST}:${PORT}`);
});
