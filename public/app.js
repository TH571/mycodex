const PROVIDERS = {
  openai: {
    label: "OpenAI Compatible",
    defaultModel: "gpt-4.1-mini",
    defaultBaseUrl: "https://api.openai.com/v1"
  },
  openrouter: {
    label: "OpenRouter",
    defaultModel: "openai/gpt-4.1-mini",
    defaultBaseUrl: "https://openrouter.ai/api/v1"
  },
  deepseek: {
    label: "DeepSeek",
    defaultModel: "deepseek-chat",
    defaultBaseUrl: "https://api.deepseek.com/v1"
  },
  anthropic: {
    label: "Anthropic",
    defaultModel: "claude-3-7-sonnet-latest",
    defaultBaseUrl: "https://api.anthropic.com/v1"
  },
  gemini: {
    label: "Gemini",
    defaultModel: "gemini-2.5-pro",
    defaultBaseUrl: "https://generativelanguage.googleapis.com"
  },
  ollama: {
    label: "Ollama",
    defaultModel: "qwen2.5-coder:7b",
    defaultBaseUrl: "http://127.0.0.1:11434"
  }
};

const STORAGE_KEY = "mycodex-state-v2";

const elements = {
  sessionList: document.getElementById("sessionList"),
  sessionTitle: document.getElementById("sessionTitle"),
  providerBadge: document.getElementById("providerBadge"),
  streamBadge: document.getElementById("streamBadge"),
  statusBadge: document.getElementById("statusBadge"),
  messageList: document.getElementById("messageList"),
  promptInput: document.getElementById("promptInput"),
  systemPrompt: document.getElementById("systemPrompt"),
  workspaceBrief: document.getElementById("workspaceBrief"),
  providerSelect: document.getElementById("providerSelect"),
  modelInput: document.getElementById("modelInput"),
  baseUrlInput: document.getElementById("baseUrlInput"),
  apiKeyInput: document.getElementById("apiKeyInput"),
  temperatureInput: document.getElementById("temperatureInput"),
  temperatureValue: document.getElementById("temperatureValue"),
  streamingToggle: document.getElementById("streamingToggle"),
  toolOutput: document.getElementById("toolOutput"),
  toolPathInput: document.getElementById("toolPathInput"),
  toolSearchInput: document.getElementById("toolSearchInput"),
  toolShellInput: document.getElementById("toolShellInput"),
  sendButton: document.getElementById("sendButton"),
  newSessionButton: document.getElementById("newSessionButton"),
  clearMessagesButton: document.getElementById("clearMessagesButton"),
  exportButton: document.getElementById("exportButton"),
  indexProjectButton: document.getElementById("indexProjectButton"),
  testProviderButton: document.getElementById("testProviderButton"),
  inspectButton: document.getElementById("inspectButton"),
  readFileButton: document.getElementById("readFileButton"),
  searchCodeButton: document.getElementById("searchCodeButton"),
  runShellButton: document.getElementById("runShellButton"),
  messageTemplate: document.getElementById("messageTemplate")
};

function createSession() {
  return {
    id: crypto.randomUUID(),
    title: "New Session",
    createdAt: new Date().toISOString(),
    messages: []
  };
}

function createDefaultState() {
  return {
    activeSessionId: "",
    workspaceBrief: "",
    settings: {
      provider: "openai",
      model: PROVIDERS.openai.defaultModel,
      baseUrl: PROVIDERS.openai.defaultBaseUrl,
      apiKey: "",
      temperature: 0.4,
      streaming: true,
      systemPrompt: "You are mycodex, a pragmatic coding assistant. Be concise, implementation-focused, and clear about tradeoffs."
    },
    sessions: []
  };
}

function loadState() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) {
      const initial = createDefaultState();
      const firstSession = createSession();
      initial.sessions.push(firstSession);
      initial.activeSessionId = firstSession.id;
      return initial;
    }
    const parsed = JSON.parse(stored);
    if (!parsed.settings) {
      parsed.settings = createDefaultState().settings;
    }
    if (typeof parsed.settings.streaming !== "boolean") {
      parsed.settings.streaming = true;
    }
    if (!parsed.sessions?.length) {
      const firstSession = createSession();
      parsed.sessions = [firstSession];
      parsed.activeSessionId = firstSession.id;
    }
    return parsed;
  } catch (error) {
    const fallback = createDefaultState();
    const firstSession = createSession();
    fallback.sessions.push(firstSession);
    fallback.activeSessionId = firstSession.id;
    return fallback;
  }
}

let state = loadState();

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function getActiveSession() {
  return state.sessions.find((session) => session.id === state.activeSessionId) || state.sessions[0];
}

function formatTime(isoString) {
  const date = new Date(isoString);
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function setStatus(text, muted = true) {
  elements.statusBadge.textContent = text;
  elements.statusBadge.classList.toggle("muted", muted);
}

function updateSessionTitle(session) {
  const firstUserMessage = session.messages.find((message) => message.role === "user");
  session.title = firstUserMessage ? firstUserMessage.content.slice(0, 36) || "Session" : "New Session";
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderSessions() {
  elements.sessionList.innerHTML = "";
  state.sessions.forEach((session) => {
    const button = document.createElement("button");
    button.className = `session-item${session.id === state.activeSessionId ? " active" : ""}`;
    button.type = "button";
    button.innerHTML = `
      <div class="session-item-title">${escapeHtml(session.title)}</div>
      <div class="session-item-meta">${new Date(session.createdAt).toLocaleDateString()}</div>
    `;
    button.addEventListener("click", () => {
      state.activeSessionId = session.id;
      saveState();
      render();
    });
    elements.sessionList.appendChild(button);
  });
}

function renderMessages() {
  const session = getActiveSession();
  elements.messageList.innerHTML = "";
  if (!session.messages.length) {
    const emptyState = document.createElement("div");
    emptyState.className = "message system";
    emptyState.innerHTML = `
      <div class="message-meta">
        <span>workspace</span>
        <span>ready</span>
      </div>
      <pre class="message-content">Start with a task like:

- Build a feature in React
- Review a code diff
- Refactor this API route
- Search for an API across the repo
- Run a shell check before patching code</pre>
    `;
    elements.messageList.appendChild(emptyState);
    return;
  }

  session.messages.forEach((message) => {
    const node = elements.messageTemplate.content.firstElementChild.cloneNode(true);
    node.classList.add(message.role);
    if (message.pending) {
      node.classList.add("pending");
    }
    node.querySelector(".role").textContent = message.role;
    node.querySelector(".timestamp").textContent = formatTime(message.createdAt);
    node.querySelector(".message-content").textContent = message.content;
    elements.messageList.appendChild(node);
  });
  elements.messageList.scrollTop = elements.messageList.scrollHeight;
}

function renderSettings() {
  Object.entries(PROVIDERS).forEach(([key, provider]) => {
    if (elements.providerSelect.querySelector(`option[value="${key}"]`)) {
      return;
    }
    const option = document.createElement("option");
    option.value = key;
    option.textContent = provider.label;
    elements.providerSelect.appendChild(option);
  });

  const { settings } = state;
  elements.providerSelect.value = settings.provider;
  elements.modelInput.value = settings.model;
  elements.baseUrlInput.value = settings.baseUrl;
  elements.apiKeyInput.value = settings.apiKey;
  elements.systemPrompt.value = settings.systemPrompt;
  elements.workspaceBrief.value = state.workspaceBrief;
  elements.temperatureInput.value = String(settings.temperature);
  elements.temperatureValue.textContent = String(settings.temperature);
  elements.streamingToggle.checked = settings.streaming;
  elements.providerBadge.textContent = PROVIDERS[settings.provider]?.label || settings.provider;
  elements.streamBadge.textContent = settings.streaming ? "Streaming On" : "Streaming Off";
}

function render() {
  const session = getActiveSession();
  elements.sessionTitle.textContent = session.title;
  renderSessions();
  renderMessages();
  renderSettings();
}

function syncSettingsFromInputs() {
  state.settings.provider = elements.providerSelect.value;
  state.settings.model = elements.modelInput.value.trim();
  state.settings.baseUrl = elements.baseUrlInput.value.trim();
  state.settings.apiKey = elements.apiKeyInput.value.trim();
  state.settings.systemPrompt = elements.systemPrompt.value;
  state.settings.temperature = Number(elements.temperatureInput.value);
  state.settings.streaming = elements.streamingToggle.checked;
  state.workspaceBrief = elements.workspaceBrief.value;
  saveState();
}

function buildMessages() {
  const session = getActiveSession();
  const messages = [];
  if (state.settings.systemPrompt.trim()) {
    messages.push({
      role: "system",
      content: state.settings.systemPrompt.trim()
    });
  }
  if (state.workspaceBrief.trim()) {
    messages.push({
      role: "system",
      content: `Workspace brief:\n${state.workspaceBrief.trim()}`
    });
  }
  session.messages.forEach((message) => {
    if (!message.pending) {
      messages.push({
        role: message.role,
        content: message.content
      });
    }
  });
  return messages;
}

function writeToolOutput(label, payload) {
  elements.toolOutput.textContent = `${label}\n\n${JSON.stringify(payload, null, 2)}`;
}

async function callTool(tool, payload) {
  setStatus(`Running ${tool}...`, false);
  const response = await fetch("/api/tools/run", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      tool,
      ...payload
    })
  });
  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(data.error || "Tool request failed");
  }
  writeToolOutput(`tool:${tool}`, data.result);
  setStatus("Ready");
  return data.result;
}

async function sendPrompt() {
  const prompt = elements.promptInput.value.trim();
  if (!prompt) {
    setStatus("Prompt required");
    return;
  }

  syncSettingsFromInputs();
  const session = getActiveSession();
  session.messages.push({
    role: "user",
    content: prompt,
    createdAt: new Date().toISOString()
  });
  updateSessionTitle(session);
  elements.promptInput.value = "";

  const assistantMessage = {
    role: "assistant",
    content: "",
    createdAt: new Date().toISOString(),
    pending: true
  };
  session.messages.push(assistantMessage);
  saveState();
  render();
  setStatus("Thinking...", false);

  try {
    if (state.settings.streaming) {
      const response = await fetch("/api/chat/stream", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          provider: state.settings.provider,
          model: state.settings.model,
          baseUrl: state.settings.baseUrl,
          apiKey: state.settings.apiKey,
          temperature: state.settings.temperature,
          messages: buildMessages()
        })
      });
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Streaming request failed");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() || "";
        for (const rawEvent of events) {
          const lines = rawEvent.split("\n");
          const eventName = lines.find((line) => line.startsWith("event:"))?.slice(6).trim();
          const dataLine = lines.find((line) => line.startsWith("data:"))?.slice(5).trim();
          if (!eventName || !dataLine) {
            continue;
          }
          const payload = JSON.parse(dataLine);
          if (eventName === "token") {
            assistantMessage.content += payload.value;
            renderMessages();
          }
          if (eventName === "error") {
            throw new Error(payload.error || "Streaming failed");
          }
        }
      }
    } else {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          provider: state.settings.provider,
          model: state.settings.model,
          baseUrl: state.settings.baseUrl,
          apiKey: state.settings.apiKey,
          temperature: state.settings.temperature,
          messages: buildMessages()
        })
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Request failed");
      }
      assistantMessage.content = data.answer || "(No content returned)";
    }

    assistantMessage.pending = false;
    saveState();
    render();
    setStatus("Ready");
  } catch (error) {
    assistantMessage.pending = false;
    assistantMessage.content = `Request failed: ${error.message}`;
    saveState();
    render();
    setStatus("Error");
  }
}

async function testProvider() {
  syncSettingsFromInputs();
  setStatus("Testing provider...", false);
  try {
    const response = await fetch("/api/provider/test", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        provider: state.settings.provider,
        model: state.settings.model,
        baseUrl: state.settings.baseUrl,
        apiKey: state.settings.apiKey,
        temperature: state.settings.temperature
      })
    });
    const data = await response.json();
    if (!response.ok || !data.ok) {
      throw new Error(data.error || "Provider test failed");
    }
    writeToolOutput("provider:test", data);
    setStatus("Provider OK");
  } catch (error) {
    writeToolOutput("provider:test", { error: error.message });
    setStatus("Provider Error");
  }
}

function createNewSession() {
  const session = createSession();
  state.sessions.unshift(session);
  state.activeSessionId = session.id;
  saveState();
  render();
}

function clearMessages() {
  const session = getActiveSession();
  session.messages = [];
  session.title = "New Session";
  saveState();
  render();
}

function exportCurrentSession() {
  const session = getActiveSession();
  const blob = new Blob([JSON.stringify(session, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${session.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "session"}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
}

function currentToolPath() {
  return elements.toolPathInput.value.trim() || ".";
}

elements.sendButton.addEventListener("click", sendPrompt);
elements.newSessionButton.addEventListener("click", createNewSession);
elements.clearMessagesButton.addEventListener("click", clearMessages);
elements.exportButton.addEventListener("click", exportCurrentSession);
elements.testProviderButton.addEventListener("click", testProvider);
elements.indexProjectButton.addEventListener("click", () => callTool("index", { target: currentToolPath() }).catch((error) => writeToolOutput("tool:index", { error: error.message })));
elements.inspectButton.addEventListener("click", () => callTool("inspect", { target: currentToolPath() }).catch((error) => writeToolOutput("tool:inspect", { error: error.message })));
elements.readFileButton.addEventListener("click", () => callTool("read", { target: currentToolPath() }).catch((error) => writeToolOutput("tool:read", { error: error.message })));
elements.searchCodeButton.addEventListener("click", () => callTool("search", { target: ".", query: elements.toolSearchInput.value }).catch((error) => writeToolOutput("tool:search", { error: error.message })));
elements.runShellButton.addEventListener("click", () => callTool("shell", { cwd: currentToolPath(), command: elements.toolShellInput.value }).catch((error) => writeToolOutput("tool:shell", { error: error.message })));
elements.temperatureInput.addEventListener("input", () => {
  elements.temperatureValue.textContent = elements.temperatureInput.value;
  syncSettingsFromInputs();
});

[
  elements.providerSelect,
  elements.modelInput,
  elements.baseUrlInput,
  elements.apiKeyInput,
  elements.systemPrompt,
  elements.workspaceBrief,
  elements.streamingToggle
].forEach((element) => {
  element.addEventListener("change", syncSettingsFromInputs);
  element.addEventListener("blur", syncSettingsFromInputs);
});

elements.providerSelect.addEventListener("change", () => {
  const previousModel = state.settings.model;
  const previousBaseUrl = state.settings.baseUrl;
  const provider = PROVIDERS[elements.providerSelect.value];
  if (!elements.modelInput.value.trim() || elements.modelInput.value === previousModel) {
    elements.modelInput.value = provider.defaultModel;
  }
  if (!elements.baseUrlInput.value.trim() || elements.baseUrlInput.value === previousBaseUrl) {
    elements.baseUrlInput.value = provider.defaultBaseUrl;
  }
  syncSettingsFromInputs();
  renderSettings();
});

elements.promptInput.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
    sendPrompt();
  }
});

render();
