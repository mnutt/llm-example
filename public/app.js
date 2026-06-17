const app = {
  bootstrap: null,
  history: []
};

function qs(selector) {
  return document.querySelector(selector);
}

function setStatus(text, isError = false) {
  const node = qs("#status");
  node.textContent = text;
  node.hidden = !text;
  node.dataset.error = isError ? "true" : "false";
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || data.error || "Request failed");
  }
  return data;
}

function addMessage(role, content) {
  app.history.push({ role, content });
  const item = document.createElement("article");
  item.className = `message ${role}`;
  const label = document.createElement("div");
  label.className = "message-role";
  label.textContent = role === "user" ? "You" : "Assistant";
  const body = document.createElement("div");
  body.className = "message-body";
  body.textContent = content;
  item.append(label, body);
  qs("#messages").append(item);
  item.scrollIntoView({ block: "end" });
}

function renderBootstrap(data) {
  app.bootstrap = data;
  qs("#connection-state").textContent = data.state.capability.connected
    ? `Connected to ${data.canonicalUrl}`
    : `Connect a provider offering ${data.canonicalUrl}`;
  qs("#connect-button").hidden = data.state.capability.connected;
  qs("#disconnect-button").hidden = !data.state.capability.connected;
  qs("#chat-form button[type='submit']").disabled = !data.state.capability.connected;
  qs("#settings-form").elements.namedItem("model").value = data.state.chat.model;
  qs("#settings-form").elements.namedItem("systemPrompt").value = data.state.chat.systemPrompt;
}

async function refresh() {
  renderBootstrap(await fetchJson("/api/bootstrap"));
}

function requestPowerbox() {
  const rpcId = `llm-${Date.now()}`;

  function listener(event) {
    if (!event.data || event.data.rpcId !== rpcId) {
      return;
    }
    window.removeEventListener("message", listener);

    if (event.data.error) {
      setStatus(String(event.data.error), true);
      return;
    }
    if (event.data.canceled) {
      setStatus("Connection request canceled.");
      return;
    }

    fetchJson("/api/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        requestToken: event.data.token,
        saveLabel: "LLM conversation API"
      })
    })
      .then(async () => {
        await refresh();
        setStatus("Connected.");
      })
      .catch((error) => setStatus(error.message, true));
  }

  window.addEventListener("message", listener);
  window.parent.postMessage(
    {
      powerboxRequest: {
        rpcId,
        query: [app.bootstrap.powerboxDescriptor],
        saveLabel: { defaultText: "LLM conversation API" }
      }
    },
    "*"
  );
}

function wireUi() {
  qs("#connect-button").addEventListener("click", requestPowerbox);
  qs("#disconnect-button").addEventListener("click", async () => {
    await fetchJson("/api/disconnect", { method: "POST" });
    await refresh();
    setStatus("Disconnected.");
  });

  qs("#settings-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    await fetchJson("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: form.elements.namedItem("model").value,
        systemPrompt: form.elements.namedItem("systemPrompt").value
      })
    });
    await refresh();
    setStatus("Settings saved.");
  });

  qs("#chat-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const field = event.currentTarget.elements.namedItem("message");
    const message = field.value.trim();
    if (!message) {
      return;
    }
    field.value = "";
    addMessage("user", message);
    const pending = "Thinking...";
    addMessage("assistant", pending);
    const pendingNode = qs("#messages .message.assistant:last-child .message-body");

    try {
      const data = await fetchJson("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message,
          history: app.history.slice(0, -2),
          model: qs("#settings-form").elements.namedItem("model").value
        })
      });
      const content = data.message || JSON.stringify(data.result, null, 2);
      pendingNode.textContent = content;
      app.history[app.history.length - 1] = { role: "assistant", content };
      setStatus("");
    } catch (error) {
      pendingNode.textContent = error.message;
      app.history.pop();
      setStatus(error.message, true);
    }
  });
}

refresh()
  .then(wireUi)
  .catch((error) => setStatus(error.message, true));
