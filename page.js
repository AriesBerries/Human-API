(() => {
  if (globalThis.__chatBridgePage) return;
  globalThis.__chatBridgePage = true;

  const STABLE_MS = 1500;
  const state = {
    messagesSelector: "",
    composerSelector: "",
    messageEl: null,
    messageLooked: false,
    composerEl: null,
    baseline: "",
    lastSeen: "",
    lastNotified: "",
    checkTimer: 0,
    stableTimer: 0,
    accepting: false,
    knownFiles: new Set(),
    observer: null,
    marking: null,
    overlay: null
  };

  function visible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 16) return false;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
      return false;
    }
    return true;
  }

  function queryMarked(selector) {
    if (!selector) return null;
    try {
      const el = document.querySelector(selector);
      return el && visible(el) ? el : null;
    } catch (error) {
      return null;
    }
  }

  function walkDeep(selector, root, depth, out) {
    if (!root || depth > 4 || out.length > 400) return;
    let found = [];
    try {
      found = [...root.querySelectorAll(selector)];
    } catch (error) {
      return;
    }
    for (const el of found) {
      out.push(el);
      if (out.length > 400) return;
    }
    const nodes = root.querySelectorAll ? [...root.querySelectorAll("*")].slice(0, 800) : [];
    for (const el of nodes) {
      if (el.shadowRoot) walkDeep(selector, el.shadowRoot, depth + 1, out);
    }
  }

  function queryAll(selector) {
    const out = [];
    walkDeep(selector, document, 0, out);
    return out;
  }

  function composer() {
    if (state.composerEl && state.composerEl.isConnected && visible(state.composerEl)) {
      return state.composerEl;
    }
    const marked = queryMarked(state.composerSelector);
    if (marked) {
      state.composerEl = marked;
      return marked;
    }

    const nodes = [
      ...queryAll("textarea"),
      ...queryAll('input[type="text"], input:not([type])'),
      ...queryAll('[contenteditable="true"], [contenteditable="plaintext-only"]'),
      ...queryAll('[role="textbox"]')
    ];
    const candidates = nodes.filter((el) => {
      if (!visible(el)) return false;
      if (el.getAttribute("role") === "searchbox" || el.type === "search" || el.type === "password") {
        return false;
      }
      if (el.disabled || el.readOnly) return false;
      return true;
    });
    candidates.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
    state.composerEl = candidates[0] || null;
    return state.composerEl;
  }

  function scoreContainer(el, box) {
    if (!el || el === document.body || el === document.documentElement) return -1;
    if (box && (el === box || box.contains(el))) return -1;
    if (!visible(el)) return -1;
    const text = (el.innerText || "").trim();
    if (text.length < 40) return -1;
    const rect = el.getBoundingClientRect();
    if (rect.height < 80 || rect.width < 160) return -1;
    const style = getComputedStyle(el);
    const scrollable = /(auto|scroll)/.test(style.overflowY) || el.scrollHeight > el.clientHeight + 20;
    let score = text.length + (scrollable ? 500 : 0) + Math.min(rect.height, 1000);
    if (box && el.contains(box)) score -= text.length / 2;
    return score;
  }

  function messageRoot() {
    if (state.messageEl && state.messageEl.isConnected) return state.messageEl;
    if (state.messageEl && !state.messageEl.isConnected) {
      state.messageEl = null;
      state.messageLooked = false;
    }
    if (state.messageLooked) return null;
    const marked = queryMarked(state.messagesSelector);
    if (marked) {
      state.messageEl = marked;
      return marked;
    }

    const box = composer();
    const seeds = queryAll('main, [role="main"], [role="log"], [role="feed"], article');
    let best = null;
    let bestScore = 0;
    for (const el of seeds) {
      const score = scoreContainer(el, box);
      if (score > bestScore) {
        best = el;
        bestScore = score;
      }
    }
    if (!best) {
      const divs = [...document.querySelectorAll("div")].slice(0, 500);
      for (const el of divs) {
        const score = scoreContainer(el, box);
        if (score > bestScore) {
          best = el;
          bestScore = score;
        }
      }
    }
    state.messageLooked = true;
    state.messageEl = best;
    return best;
  }

  function readComposerValue(el) {
    if (!el) return "";
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") return el.value || "";
    return (el.innerText || "").trim();
  }

  function currentText() {
    const root = messageRoot();
    if (!root) return (document.body?.innerText || "").trim();
    let text = (root.innerText || "").trim();
    const box = composer();
    if (box && root.contains(box)) {
      const draft = readComposerValue(box).trim();
      if (draft && text.endsWith(draft)) text = text.slice(0, -draft.length).trim();
    }
    return text;
  }

  function cssPath(el) {
    if (!(el instanceof Element)) return "";
    if (el.id) return `#${CSS.escape(el.id)}`;
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 6) {
      if (node.id) {
        parts.unshift(`#${CSS.escape(node.id)}`);
        break;
      }
      let part = node.tagName.toLowerCase();
      const parent = node.parentElement;
      if (parent) {
        const same = [...parent.children].filter((child) => child.tagName === node.tagName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      node = node.parentElement;
    }
    return parts.join(" > ");
  }

  function commitBaseline() {
    state.baseline = currentText();
    state.lastSeen = state.baseline;
    state.lastNotified = state.baseline;
    state.accepting = true;
    rememberFiles();
  }

  function notifyStable() {
    const text = currentText();
    if (!state.accepting || !text || text === state.baseline || text === state.lastNotified) return;
    state.lastNotified = text;
    chrome.runtime.sendMessage(
      {
        type: "pageEvent",
        event: "stable",
        previous: state.baseline,
        current: text
      },
      () => {
        void chrome.runtime.lastError;
      }
    );
  }

  function scheduleCheck() {
    clearTimeout(state.checkTimer);
    state.checkTimer = setTimeout(() => {
      const text = currentText();
      if (!state.accepting) {
        if (text !== state.baseline) {
          clearTimeout(state.stableTimer);
          state.stableTimer = setTimeout(commitBaseline, STABLE_MS);
        }
        return;
      }
      if (text === state.lastSeen) return;
      state.lastSeen = text;
      clearTimeout(state.stableTimer);
      state.stableTimer = setTimeout(() => {
        if (currentText() === state.lastSeen) notifyStable();
      }, STABLE_MS);
    }, 200);
  }

  function watch() {
    if (state.observer) state.observer.disconnect();
    const target = messageRoot() || document.body;
    if (!target) return;
    state.observer = new MutationObserver(() => scheduleCheck());
    state.observer.observe(target, { childList: true, subtree: true, characterData: true });
  }

  function arm(message) {
    state.messagesSelector = message.messagesSelector || "";
    state.composerSelector = message.composerSelector || "";
    state.messageEl = null;
    state.messageLooked = false;
    state.composerEl = null;
    clearTimeout(state.checkTimer);
    clearTimeout(state.stableTimer);
    state.accepting = false;
    state.baseline = currentText();
    state.lastSeen = state.baseline;
    state.lastNotified = state.baseline;
    watch();
    closeOverlay();
    showBadge(message.role, message.partner);
    rememberFiles();
    state.stableTimer = setTimeout(commitBaseline, STABLE_MS);
    return {
      ok: true,
      text: state.baseline,
      composerText: readComposerValue(composer()),
      hasComposer: Boolean(composer())
    };
  }

  function rebase() {
    clearTimeout(state.checkTimer);
    clearTimeout(state.stableTimer);
    state.accepting = true;
    state.baseline = currentText();
    state.lastSeen = state.baseline;
    state.lastNotified = state.baseline;
    rememberFiles();
    watch();
    return { ok: true };
  }

  function quiet() {
    clearTimeout(state.checkTimer);
    clearTimeout(state.stableTimer);
    if (state.observer) state.observer.disconnect();
    state.observer = null;
    closeOverlay();
    hideBadge();
    return { ok: true };
  }

  function containsProbe(el, text) {
    const got = readComposerValue(el).replace(/\s+/g, " ").trim();
    const want = String(text || "").replace(/\s+/g, " ").trim();
    if (!want) return false;
    return got.includes(want.slice(0, 80));
  }

  function setNativeValue(el, text) {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
    if (descriptor?.set) descriptor.set.call(el, text);
    else el.value = text;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function focusEnd(el) {
    el.focus();
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      const end = (el.value || "").length;
      try {
        el.setSelectionRange(end, end);
      } catch (error) {
        // Some inputs reject a selection range.
      }
      return;
    }
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function tryInsert(el, text) {
    if (containsProbe(el, text)) return true;
    focusEnd(el);
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      setNativeValue(el, text);
      if (containsProbe(el, text)) return true;
    }

    try {
      if (document.execCommand("insertText", false, text) && containsProbe(el, text)) return true;
    } catch (error) {
      // The editor rejected the command.
    }

    try {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      el.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
    } catch (error) {
      // This browser refused a synthetic paste.
    }
    if (containsProbe(el, text)) return true;

    el.dispatchEvent(
      new InputEvent("beforeinput", {
        bubbles: true,
        cancelable: true,
        inputType: "insertText",
        data: text
      })
    );
    return containsProbe(el, text);
  }

  function buttonLabel(button) {
    return `${button.getAttribute("aria-label") || ""} ${button.getAttribute("title") || ""} ${button.innerText || ""}`;
  }

  function nearbySendButton(box) {
    const boxRect = box.getBoundingClientRect();
    let best = null;
    let bestDistance = Infinity;
    for (const button of queryAll('button, [role="button"]')) {
      if (button.disabled || !visible(button)) continue;
      const label = buttonLabel(button);
      const submit = button.getAttribute("type") === "submit";
      if (!submit && !/send|submit/i.test(label)) continue;
      const rect = button.getBoundingClientRect();
      const distance = Math.abs(rect.top - boxRect.bottom) + Math.abs(rect.left - boxRect.right);
      if (distance < bestDistance && distance < 400) {
        best = button;
        bestDistance = distance;
      }
    }
    return best;
  }

  function pressEnter(box) {
    for (const type of ["keydown", "keypress", "keyup"]) {
      box.dispatchEvent(
        new KeyboardEvent(type, {
          key: "Enter",
          code: "Enter",
          keyCode: 13,
          which: 13,
          bubbles: true,
          cancelable: true
        })
      );
    }
    return "enter";
  }

  function extensionOf(value) {
    const clean = String(value || "").split("?")[0].split("#")[0];
    const base = clean.split("/").pop() || "";
    const dot = base.lastIndexOf(".");
    if (dot <= 0 || dot === base.length - 1) return "";
    return base.slice(dot + 1).toLowerCase();
  }

  function looksLikeFile(name, href) {
    return Boolean(extensionOf(name) || extensionOf(href));
  }

  function fileKey(item) {
    return item.href || `nodownload:${item.name}`;
  }

  function scanFileCandidates(onlyNew) {
    const root = messageRoot() || document.body;
    const items = [];
    const seen = new Set();
    for (const el of root.querySelectorAll("a[href], button, [role='button']")) {
      const label = (el.getAttribute("download") || el.getAttribute("aria-label") || el.innerText || "")
        .split("\n")[0]
        .trim();
      const href = typeof el.href === "string" ? el.href : "";
      const hrefName = (href.split("/").pop() || "").split("?")[0];
      const name = looksLikeFile(label, "") ? label : hrefName || label || "file";
      if (!looksLikeFile(name, href) && !el.hasAttribute("download")) continue;
      const item = {
        name: name.slice(0, 180),
        href,
        downloadable: Boolean(href) && !href.startsWith("javascript:")
      };
      const key = fileKey(item);
      if (seen.has(key)) continue;
      if (onlyNew && state.knownFiles?.has(key)) continue;
      seen.add(key);
      items.push(item);
    }
    return items;
  }

  function rememberFiles() {
    state.knownFiles = new Set(scanFileCandidates(false).map((item) => fileKey(item)));
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || "").split(",")[1] || "");
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  async function readFiles(requested) {
    const files = [];
    const limitations = [];
    for (const item of requested || []) {
      try {
        const response = await fetch(item.href, { credentials: "include" });
        if (!response.ok) throw new Error(String(response.status));
        const blob = await response.blob();
        if (blob.size > 4000000) {
          limitations.push({ name: item.name, reason: "Larger than 4 MB, so it was not passed." });
          continue;
        }
        files.push({
          name: item.name,
          href: item.href,
          mime: blob.type || "application/octet-stream",
          base64: await blobToBase64(blob)
        });
      } catch (error) {
        limitations.push({
          name: item.name,
          reason: "Not a standard download. The link could not be read from the page."
        });
      }
    }
    return { files, limitations };
  }

  function nearestFileInput(box) {
    const inputs = queryAll('input[type="file"]');
    if (!inputs.length) return null;
    if (!box) return inputs[0];
    const origin = box.getBoundingClientRect();
    return inputs.sort((a, b) => {
      const da = Math.abs(a.getBoundingClientRect().top - origin.bottom);
      const db = Math.abs(b.getBoundingClientRect().top - origin.bottom);
      return da - db;
    })[0];
  }

  function missingButtonNote(files) {
    const lines = files.map(
      (file) => `- **${file.name}** — Downloaded, but this chat has no file button, so it was not attached.`
    );
    return [
      "",
      "## File limitation",
      "",
      "Human API prefers a markdown file when the download is real. These could not be attached:",
      "",
      ...lines
    ].join("\n");
  }

  function sendText(text, files = []) {
    const box = composer();
    if (!box) return Promise.resolve({ ok: false, error: "composer-not-found" });
    const existing = readComposerValue(box).trim();
    if (existing && !containsProbe(box, text)) {
      return Promise.resolve({ ok: false, error: "dirty-composer", composerText: existing });
    }
    const input = nearestFileInput(box);
    let outbound = text;
    let attached = [];
    if (files.length && input) {
      const transfer = new DataTransfer();
      for (const file of files) {
        const bytes = Uint8Array.from(atob(file.base64), (char) => char.charCodeAt(0));
        transfer.items.add(new File([bytes], file.name, { type: file.mime || "application/octet-stream" }));
      }
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      attached = files.map((file) => file.name);
    } else if (files.length) {
      outbound = `${text}${missingButtonNote(files)}`;
    }
    box.click();
    tryInsert(box, outbound);
    return new Promise((resolve) => {
      setTimeout(() => {
        if (!containsProbe(box, outbound)) {
          resolve({ ok: false, error: "insert-failed" });
          return;
        }
        const button = nearbySendButton(box);
        if (button) button.click();
        else pressEnter(box);
        resolve({ ok: true, sentText: outbound, filesAttached: attached, composerText: readComposerValue(box) });
      }, 60);
    });
  }

  function hideBadge() {
    if (state.badge) state.badge.remove();
    state.badge = null;
  }

  function showBadge(role, partner) {
    if (role !== "A" && role !== "B") return;
    hideBadge();
    const host = document.createElement("div");
    host.id = "chat-bridge-badge";
    host.style.cssText =
      "all: initial; display: block; position: fixed; left: 16px; bottom: 16px; z-index: 2147483646; pointer-events: none;";
    const shadow = host.attachShadow({ mode: "open" });
    const chip = document.createElement("div");
    const color = role === "A" ? "#0f6e56" : "#1d4e89";
    chip.style.cssText = `display: flex; gap: 10px; align-items: flex-start; max-width: min(560px, calc(100vw - 32px)); padding: 8px 12px 8px 8px; background: ${color}; color: #f7fbf8; font: 13px/1.35 "Segoe UI Variable", "Segoe UI", sans-serif; border-radius: 16px; box-shadow: 0 10px 28px rgba(23, 33, 28, .28);`;
    const letter = document.createElement("strong");
    letter.textContent = role;
    letter.style.cssText = "display: grid; place-items: center; flex: none; width: 28px; height: 28px; border-radius: 999px; background: rgba(255,255,255,.18); font-size: 14px; line-height: 1;";
    const text = document.createElement("span");
    text.style.cssText = "min-width: 0;";
    const name = document.createElement("b");
    name.textContent = `Human API ${role}`;
    name.style.cssText = "display: block;";
    const own = document.createElement("small");
    own.textContent = location.href;
    own.style.cssText = "display: block; font-weight: 650; overflow-wrap: anywhere;";
    const other = document.createElement("small");
    other.textContent = partner ? `linked with ${partner}` : "linked tab";
    other.style.cssText = "display: block; font-weight: 500; opacity: .9; overflow-wrap: anywhere;";
    text.append(name, own, other);
    chip.append(letter, text);
    shadow.appendChild(chip);
    document.documentElement.appendChild(host);
    state.badge = host;
  }

  function closeOverlay() {
    state.marking = null;
    document.removeEventListener("click", onMarkClick, true);
    if (state.overlay) state.overlay.remove();
    state.overlay = null;
  }

  function showOverlay(step) {
    closeOverlay();
    state.marking = step;
    const host = document.createElement("div");
    host.id = "chat-bridge-overlay";
    host.style.cssText = "all: initial; display: block; position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 2147483647; pointer-events: none;";
    const shadow = host.attachShadow({ mode: "open" });
    const banner = document.createElement("div");
    banner.textContent =
      step === "messages"
        ? "Human API: click the message list."
        : "Human API: click the text box.";
    banner.style.cssText =
      "pointer-events: none; background: #1c1915; color: #f6f1e7; font: 14px/1.4 Georgia, serif; padding: 10px 14px; border-radius: 999px; box-shadow: 0 8px 24px rgba(0,0,0,.25);";
    shadow.appendChild(banner);
    document.documentElement.appendChild(host);
    state.overlay = host;
    document.addEventListener("click", onMarkClick, true);
  }

  function composerMarkTarget(el) {
    return (
      el.closest(
        'textarea, input, [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"]'
      ) || el
    );
  }

  function messageMarkTarget(el) {
    const explicit = el.closest('main, [role="main"], [role="log"], [role="feed"]');
    if (explicit && explicit !== document.body) return explicit;
    let node = el;
    let best = el;
    while (node.parentElement && node.parentElement !== document.body) {
      const parent = node.parentElement;
      const rect = parent.getBoundingClientRect();
      if (rect.height < 100) break;
      best = parent;
      if (rect.height > window.innerHeight * 0.92 && rect.width > window.innerWidth * 0.92) break;
      node = parent;
    }
    return best;
  }

  function onMarkClick(event) {
    const path = event.composedPath?.() || [];
    if (path.includes(state.overlay)) return;
    const el = event.target instanceof Element ? event.target : null;
    if (!el || el === document.documentElement || el === document.body) return;
    event.preventDefault();
    event.stopPropagation();
    const kind = state.marking;
    const target = kind === "composer" ? composerMarkTarget(el) : messageMarkTarget(el);
    const selector = cssPath(target);
    if (kind === "messages") {
      state.messagesSelector = selector;
      state.messageEl = target;
      state.messageLooked = true;
      chrome.runtime.sendMessage({ type: "pageEvent", event: "marked", kind, selector }, () => {
        void chrome.runtime.lastError;
      });
      showOverlay("composer");
      return;
    }
    if (kind === "composer") {
      state.composerSelector = selector;
      state.composerEl = target;
      chrome.runtime.sendMessage({ type: "pageEvent", event: "marked", kind: "composer", selector }, () => {
        void chrome.runtime.lastError;
      });
      closeOverlay();
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== "string") return;
    if (message.type === "ping") {
      sendResponse({ ok: true });
      return;
    }
    if (message.type === "badge") {
      showBadge(message.role, message.partner);
      sendResponse({ ok: true });
      return;
    }
    if (message.type === "arm") {
      sendResponse(arm(message));
      return;
    }
    if (message.type === "rebase") {
      sendResponse(rebase());
      return;
    }
    if (message.type === "quiet") {
      sendResponse(quiet());
      return;
    }
    if (message.type === "query") {
      sendResponse({
        ok: true,
        text: currentText(),
        composerText: readComposerValue(composer()),
        hasComposer: Boolean(composer())
      });
      return;
    }
    if (message.type === "filePolicy") {
      const input = nearestFileInput(composer());
      sendResponse({
        ok: true,
        hasFileInput: Boolean(input),
        accept: input ? input.getAttribute("accept") || "" : ""
      });
      return;
    }
    if (message.type === "listFiles") {
      sendResponse({ ok: true, files: scanFileCandidates(true) });
      return;
    }
    if (message.type === "readFiles") {
      readFiles(message.files).then((result) => sendResponse({ ok: true, ...result }));
      return true;
    }
    if (message.type === "sendText") {
      sendText(message.text, message.files || []).then(sendResponse);
      return true;
    }
    if (message.type === "startMark") {
      showOverlay("messages");
      sendResponse({ ok: true });
    }
  });
})();
