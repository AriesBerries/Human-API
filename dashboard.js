import { clampMaxHops } from "./relay.js";

const tabA = document.querySelector("#tab-a");
const tabB = document.querySelector("#tab-b");
const hops = document.querySelector("#hops");
const untilStop = document.querySelector("#until-stop");
const status = document.querySelector("#status");
const log = document.querySelector("#log");

const REASONS = {
  "hop-limit": "Stopped after the forward limit.",
  duplicate: "Stopped because the next reply repeated the text just sent.",
  "dirty-composer": "Stopped because the other chat box already has text.",
  "composer-not-found": "Click the message list, then the text box, in each tab that asks.",
  "insert-failed": "Could not type into that chat box. Use Pick boxes, then click the message list and the text box.",
  "tab-closed": "Stopped because a linked tab closed.",
  paused: "Paused. Resume continues from the next finished reply.",
  stopped: "Stopped.",
  "recovery-limit": "Stopped because the other chat rejected the files again. The files that pass were already sent once."
};

function tabLabel(tab) {
  const url = tab.url || "";
  let host = "";
  try {
    host = new URL(url).host;
  } catch (error) {
    host = "";
  }
  const title = (tab.title || host || "Untitled").replace(/\s+/g, " ").trim();
  const short = title.length > 64 ? `${title.slice(0, 61)}...` : title;
  return url ? `${short} — ${url}` : short;
}

function fillSelect(select, tabs, selected) {
  const current = selected || select.value;
  select.replaceChildren();
  const empty = document.createElement("option");
  empty.value = "";
  empty.textContent = tabs.length ? "Choose a tab" : "No web tabs open";
  select.appendChild(empty);
  for (const tab of tabs) {
    const option = document.createElement("option");
    option.value = String(tab.id);
    option.textContent = tabLabel(tab);
    select.appendChild(option);
  }
  if (current && [...select.options].some((option) => option.value === current)) {
    select.value = current;
  }
}

async function refreshTabs(preferred = {}) {
  const tabs = await chrome.tabs.query({});
  const pages = tabs
    .filter((tab) => /^https?:\/\//i.test(tab.url || ""))
    .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  fillSelect(tabA, pages, preferred.tabA ? String(preferred.tabA) : "");
  fillSelect(tabB, pages, preferred.tabB ? String(preferred.tabB) : "");
}

function describe(state) {
  if (!state || state.status === "idle") {
    return "Link two tabs, then send the first message yourself in either chat.";
  }
  const count = state.maxHops == null
    ? `Forwards: ${state.hopCount}. Running until you stop.`
    : `Forwards: ${state.hopCount} of ${state.maxHops}.`;
  if (state.status === "watching") return `Watching tabs A and B. ${count} Send a message in either linked tab.`;
  if (state.status === "sending") return `Sending a reply between tabs A and B. ${count}`;
  if (state.status === "needs-mark") {
    return `${REASONS[state.reason] || "Show the extension which areas to use."} ${count}`;
  }
  if (state.status === "paused") return `${REASONS.paused} ${count}`;
  return `${REASONS[state.reason] || "Stopped."} ${count}`;
}

function renderPair(state) {
  const pair = document.querySelector("#pair");
  const list = document.querySelector("#pair-list");
  const linked = Boolean(state?.tabA && state?.tabB);
  pair.hidden = !linked;
  list.replaceChildren();
  if (!linked) return;

  const running = ["watching", "sending", "paused", "needs-mark"].includes(state.status);
  document.querySelector("#pair-title").textContent = running ? "These two tabs" : "Last linked tabs";
  const rows = [
    ["A", state.tabA, state.tabATitle, state.tabAUrl],
    ["B", state.tabB, state.tabBTitle, state.tabBUrl]
  ];
  for (const [role, tabId, title, url] of rows) {
    const slot = document.createElement("div");
    slot.className = "slot";
    const letter = document.createElement("div");
    letter.className = `letter ${role.toLowerCase()}`;
    letter.textContent = role;
    const copy = document.createElement("div");
    const heading = document.createElement("p");
    heading.className = "title";
    heading.textContent = title || `Tab ${role}`;
    const site = document.createElement("p");
    site.className = "site";
    site.textContent = url || "Web tab";
    copy.append(heading, site);
    const show = document.createElement("button");
    show.type = "button";
    show.dataset.tab = String(tabId);
    show.textContent = "Show tab";
    slot.append(letter, copy, show);
    list.appendChild(slot);
  }
}

function render(state) {
  status.textContent = describe(state);
  renderPair(state);
  const running = state && ["watching", "sending", "paused", "needs-mark"].includes(state.status);
  document.querySelector("#pause").disabled = !state || !["watching", "sending", "needs-mark"].includes(state.status);
  document.querySelector("#resume").disabled = !state || state.status !== "paused";
  document.querySelector("#stop").disabled = !running;
  document.querySelector("#pick").disabled = !state?.tabA || !state?.tabB;

  log.replaceChildren();
  const entries = state?.transcript || [];
  if (!entries.length) {
    const item = document.createElement("li");
    item.className = "empty";
    item.textContent = "Nothing forwarded yet.";
    log.appendChild(item);
    return;
  }
  for (const entry of entries) {
    const item = document.createElement("li");
    const route = document.createElement("p");
    route.className = "route";
    const when = new Date(entry.at).toLocaleTimeString();
    route.textContent = `${when} · ${entry.from} to ${entry.to}`;
    const body = document.createElement("p");
    body.className = "body";
    body.textContent = entry.text;
    item.append(route, body);
    if (entry.files?.length) {
      const files = document.createElement("p");
      files.className = "meta files";
      files.textContent = `Files passed: ${entry.files.join(", ")}`;
      item.append(files);
    }
    if (entry.heldBack?.length) {
      const held = document.createElement("p");
      held.className = "meta held";
      held.textContent = `Held back: ${entry.heldBack.join(", ")}`;
      item.append(held);
    }
    if (entry.recovered) {
      const again = document.createElement("p");
      again.className = "meta recovered";
      again.textContent = "Started over with the files that pass.";
      item.append(again);
    }
    log.appendChild(item);
  }
}

async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) {
    status.textContent = response?.error || "The extension could not do that.";
    return null;
  }
  render(response.state);
  return response.state;
}

untilStop.addEventListener("change", () => {
  hops.disabled = untilStop.checked;
});

document.querySelector("#refresh").addEventListener("click", () => {
  refreshTabs().catch((error) => {
    status.textContent = error.message;
  });
});

document.querySelector("#link").addEventListener("click", () => {
  const left = Number(tabA.value);
  const right = Number(tabB.value);
  if (!left || !right) {
    status.textContent = "Choose two tabs.";
    return;
  }
  if (left === right) {
    status.textContent = "Pick two different tabs.";
    return;
  }
  const maxHops = untilStop.checked ? null : clampMaxHops(hops.value);
  send({ type: "link", tabA: left, tabB: right, maxHops }).catch((error) => {
    status.textContent = error.message;
  });
});

document.querySelector("#pause").addEventListener("click", () => send({ type: "pause" }));
document.querySelector("#resume").addEventListener("click", () => send({ type: "resume" }));
document.querySelector("#stop").addEventListener("click", () => send({ type: "stop" }));
document.querySelector("#pick").addEventListener("click", () => send({ type: "pickBoxes" }));

document.querySelector("#pair-list").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-tab]");
  if (!button) return;
  const tabId = Number(button.dataset.tab);
  chrome.tabs
    .get(tabId)
    .then(async (tab) => {
      await chrome.tabs.update(tabId, { active: true });
      if (tab.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true });
    })
    .catch(() => {
      status.textContent = "That tab is no longer open.";
    });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.session) render(changes.session.newValue);
});

let state = null;
let loaded = false;
try {
  const initial = await chrome.runtime.sendMessage({ type: "getState" });
  state = initial?.state || null;
  loaded = true;
} catch (error) {
  status.textContent = "Reload this tab if the extension just finished installing.";
}
await refreshTabs(state || {});
if (loaded) render(state);
