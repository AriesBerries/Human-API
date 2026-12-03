import {
  clampMaxHops,
  evaluateHandoff,
  extractNewReply,
  partitionDestinationFiles,
  planFileHandoff,
  planRecovery,
  withFileNote
} from "./relay.js";

const SESSION_KEY = "session";
const MARKS_KEY = "marks";

function emptySession() {
  return {
    tabA: null,
    tabB: null,
    tabATitle: "",
    tabBTitle: "",
    tabAUrl: "",
    tabBUrl: "",
    status: "idle",
    reason: "",
    hopCount: 0,
    maxHops: 4,
    lastForwarded: "",
    expectFrom: null,
    insertedByTab: {},
    pendingText: "",
    pendingDest: null,
    pendingStable: null,
    attemptedFiles: [],
    heldLimitations: [],
    recoveryRetries: 0,
    recoveryOriginal: "",
    pauseRequested: false,
    stopRequested: false,
    transcript: [],
    updatedAt: 0
  };
}

let session = emptySession();
let readyPromise = null;
let handling = false;
let carriedFiles = [];
let pendingPrepared = null;

function whenReady() {
  if (!readyPromise) {
    readyPromise = chrome.storage.local.get(SESSION_KEY).then((data) => {
      session = { ...emptySession(), ...(data[SESSION_KEY] || {}) };
    });
  }
  return readyPromise;
}

function publicState() {
  return {
    tabA: session.tabA,
    tabB: session.tabB,
    tabATitle: session.tabATitle,
    tabBTitle: session.tabBTitle,
    tabAUrl: session.tabAUrl,
    tabBUrl: session.tabBUrl,
    status: session.status,
    reason: session.reason,
    hopCount: session.hopCount,
    maxHops: session.maxHops,
    lastForwarded: session.lastForwarded,
    transcript: session.transcript
  };
}

async function saveSession() {
  session.updatedAt = Date.now();
  await chrome.storage.local.set({ [SESSION_KEY]: session });
}

function isWebTab(tab) {
  return Boolean(tab?.url && /^https?:\/\//i.test(tab.url));
}

function otherTab(tabId) {
  if (tabId === session.tabA) return session.tabB;
  if (tabId === session.tabB) return session.tabA;
  return null;
}

function titleFor(tabId) {
  if (tabId === session.tabA) return session.tabATitle || "Tab A";
  if (tabId === session.tabB) return session.tabBTitle || "Tab B";
  return "Tab";
}

function urlFor(tabId) {
  if (tabId === session.tabA) return session.tabAUrl || "";
  if (tabId === session.tabB) return session.tabBUrl || "";
  return "";
}

function siteOf(url) {
  try {
    const parsed = new URL(url);
    const tail = parsed.pathname.split("/").filter(Boolean).pop() || "";
    if (!tail || tail.length > 28) return parsed.host;
    return `${parsed.host}/${tail}`;
  } catch (error) {
    return "";
  }
}

function describeTab(tabId) {
  const title = titleFor(tabId);
  const site = siteOf(urlFor(tabId));
  return site ? `${title} (${site})` : title;
}

async function inject(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["page.js"]
  });
}

async function sendToTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (error) {
    await inject(tabId);
    return chrome.tabs.sendMessage(tabId, message);
  }
}

async function marksFor(tabId) {
  const tab = await chrome.tabs.get(tabId);
  const origin = new URL(tab.url).origin;
  const data = await chrome.storage.local.get(MARKS_KEY);
  return data[MARKS_KEY]?.[origin] || {};
}

async function armMessage(tabId) {
  const mark = await marksFor(tabId);
  const role = tabId === session.tabA ? "A" : "B";
  return {
    type: "arm",
    role,
    partner: describeTab(otherTab(tabId)),
    messagesSelector: mark.messages || "",
    composerSelector: mark.composer || ""
  };
}

async function arm(tabId) {
  return sendToTab(tabId, await armMessage(tabId));
}

async function quiet(tabId) {
  if (!tabId) return;
  try {
    await chrome.action.setBadgeText({ text: "", tabId });
  } catch (error) {
    // The tab may already be gone.
  }
  try {
    await chrome.tabs.sendMessage(tabId, { type: "quiet" });
  } catch (error) {
    // The page script may already be gone.
  }
}

async function paintPairMarks() {
  await paintTab(session.tabA, "A");
  await paintTab(session.tabB, "B");
}

async function paintTab(tabId, role) {
  if (!tabId) return;
  const color = role === "A" ? "#0f6e56" : "#1d4e89";
  try {
    await chrome.action.setBadgeText({ text: role, tabId });
    await chrome.action.setBadgeBackgroundColor({ color, tabId });
  } catch (error) {
    // Badge updates fail once the tab is gone.
  }
  try {
    await chrome.tabs.sendMessage(tabId, {
      type: "badge",
      role,
      partner: describeTab(otherTab(tabId))
    });
  } catch (error) {
    // The page script is attached on the next arm.
  }
}

function fail(error) {
  return { ok: false, error: error?.message || String(error), state: publicState() };
}

async function link({ tabA, tabB, maxHops }) {
  if (!tabA || !tabB || tabA === tabB) {
    throw new Error("Pick two different tabs.");
  }
  const [first, second] = await Promise.all([chrome.tabs.get(tabA), chrome.tabs.get(tabB)]);
  if (!isWebTab(first) || !isWebTab(second)) {
    throw new Error("Both tabs have to be normal web pages.");
  }

  await quiet(session.tabA);
  await quiet(session.tabB);
  carriedFiles = [];
  pendingPrepared = null;
  session = emptySession();
  session.tabA = first.id;
  session.tabB = second.id;
  session.tabATitle = first.title || first.url;
  session.tabBTitle = second.title || second.url;
  session.tabAUrl = first.url || "";
  session.tabBUrl = second.url || "";
  session.maxHops = clampMaxHops(maxHops);
  session.status = "watching";
  await saveSession();

  await inject(first.id);
  await inject(second.id);
  const armedA = await arm(first.id);
  const armedB = await arm(second.id);
  const missing = [];
  if (!armedA?.hasComposer) missing.push(first.id);
  if (!armedB?.hasComposer) missing.push(second.id);

  if (missing.length) {
    session.status = "needs-mark";
    session.reason = "composer-not-found";
    await saveSession();
    for (const tabId of missing) {
      await sendToTab(tabId, { type: "startMark" });
    }
  }

  await paintPairMarks();
  return { ok: true, state: publicState() };
}

async function pause() {
  if (session.status === "sending") {
    session.pauseRequested = true;
    await saveSession();
    return { ok: true, state: publicState() };
  }
  if (session.status === "watching" || session.status === "needs-mark") {
    session.status = "paused";
    session.reason = "paused";
    await saveSession();
  }
  return { ok: true, state: publicState() };
}

async function resume() {
  if (session.status !== "paused") return { ok: true, state: publicState() };
  session.status = "watching";
  session.reason = "";
  const pending = session.pendingStable;
  session.pendingStable = null;
  await saveSession();
  if (pending) await processStable(pending.tabId, pending.previous, pending.current);
  return { ok: true, state: publicState() };
}

async function stop() {
  session.stopRequested = true;
  if (session.status !== "sending") {
    session.status = "stopped";
    session.reason = "stopped";
    session.expectFrom = null;
    session.stopRequested = false;
    session.pendingText = "";
    session.attemptedFiles = [];
    session.heldLimitations = [];
    session.recoveryRetries = 0;
    session.recoveryOriginal = "";
    carriedFiles = [];
    pendingPrepared = null;
    await saveSession();
    await quiet(session.tabA);
    await quiet(session.tabB);
  }
  return { ok: true, state: publicState() };
}

async function pickBoxes() {
  if (!session.tabA || !session.tabB) {
    throw new Error("Link two tabs first.");
  }
  session.status = "needs-mark";
  session.reason = "composer-not-found";
  await saveSession();
  await sendToTab(session.tabA, { type: "startMark" });
  await sendToTab(session.tabB, { type: "startMark" });
  return { ok: true, state: publicState() };
}

async function filesForHandoff(sourceId, destId) {
  try {
    const listed = await sendToTab(sourceId, { type: "listFiles" });
    const plan = planFileHandoff(listed?.files || []);
    const limitations = [...plan.limitations];
    let files = [];
    if (plan.attach.length) {
      const read = await sendToTab(sourceId, { type: "readFiles", files: plan.attach });
      files = read?.files || [];
      limitations.push(...(read?.limitations || []));
    }
    if (files.length) {
      const policy = await sendToTab(destId, { type: "filePolicy" });
      if (!policy?.hasFileInput) {
        limitations.push(
          ...files.map((file) => ({
            name: file.name,
            reason: "Downloaded, but this chat has no file button, so it was not attached."
          }))
        );
        files = [];
      } else {
        const split = partitionDestinationFiles(files, policy.accept || "");
        files = split.attach;
        limitations.push(...split.limitations);
      }
    }
    return { files, limitations };
  } catch (error) {
    return {
      files: [],
      limitations: [{ name: "file", reason: "The source tab closed before its files could be read." }]
    };
  }
}

function resolveCarried(files) {
  return (files || []).map((file) => {
    const cached = carriedFiles.find((item) => item.name === file.name && item.base64);
    return cached || file;
  });
}

async function deliver(destId, sourceId, text, prepared) {
  session.status = "sending";
  session.pendingText = text;
  session.pendingDest = destId;
  pendingPrepared = prepared || null;
  await saveSession();

  const handoff = prepared
    ? { files: resolveCarried(prepared.files || []), limitations: [...(prepared.limitations || [])] }
    : await filesForHandoff(sourceId, destId);
  let files = handoff.files;
  if (prepared && files.some((file) => !file.base64)) {
    try {
      const read = await sendToTab(sourceId, { type: "readFiles", files });
      const fresh = new Map((read?.files || []).map((file) => [file.name, file]));
      const alreadyNoted = new Set((read?.limitations || []).map((item) => item.name));
      const kept = [];
      for (const file of files) {
        if (file.base64) {
          kept.push(file);
          continue;
        }
        const again = fresh.get(file.name);
        if (again?.base64) kept.push(again);
        else if (!alreadyNoted.has(file.name)) {
          handoff.limitations.push({
            name: file.name,
            reason: "The handoff started over, but this file could not be read again."
          });
        }
      }
      files = kept;
      handoff.limitations.push(...(read?.limitations || []));
    } catch (error) {
      handoff.limitations.push({
        name: "file",
        reason: "The handoff started over, but the source tab closed before the passing files could be read again."
      });
      files = [];
    }
  }
  const outbound = prepared && files.length === (prepared.files || []).length
    ? prepared.message
    : withFileNote(text, handoff.limitations);
  let result;
  try {
    result = await sendToTab(destId, { type: "sendText", text: outbound, files });
  } catch (error) {
    session.status = "stopped";
    session.reason = "tab-closed";
    session.pendingText = "";
    await saveSession();
    return;
  }

  if (!result?.ok) {
    session.pendingText = text;
    session.pendingDest = destId;
    if (result?.error === "dirty-composer") {
      session.status = "stopped";
      session.reason = "dirty-composer";
      session.pendingText = "";
      await saveSession();
      return;
    }
    session.status = "needs-mark";
    session.reason = result?.error || "composer-not-found";
    await saveSession();
    try {
      await sendToTab(destId, { type: "startMark" });
    } catch (error) {
      session.status = "stopped";
      session.reason = "tab-closed";
      await saveSession();
    }
    return;
  }

  const sentText = result.sentText || outbound;
  const attachedNames = new Set((result.filesAttached || []).map((name) => String(name).toLowerCase()));
  const carried = files.filter((file) => attachedNames.has(String(file.name).toLowerCase()));
  carriedFiles = carried;
  session.attemptedFiles = carried.map(({ name, href, mime }) => ({
    name,
    href: href || "",
    mime: mime || ""
  }));
  session.heldLimitations = handoff.limitations;
  if (!prepared) {
    session.recoveryRetries = 0;
    session.recoveryOriginal = text;
  }
  if (!prepared || prepared.countsAsHop !== false) session.hopCount += 1;
  session.lastForwarded = sentText;
  session.insertedByTab[destId] = sentText;
  session.pendingText = "";
  session.pendingDest = null;
  pendingPrepared = null;
  session.transcript = [
    ...session.transcript,
    {
      at: Date.now(),
      from: titleFor(sourceId),
      to: titleFor(destId),
      text: sentText,
      files: result.filesAttached || [],
      heldBack: handoff.limitations.map((item) => item.name),
      recovered: Boolean(prepared)
    }
  ].slice(-30);

  try {
    await sendToTab(sourceId, { type: "rebase" });
    await sendToTab(destId, { type: "rebase" });
  } catch (error) {
    session.status = "stopped";
    session.reason = "tab-closed";
    await saveSession();
    return;
  }

  if (session.stopRequested) {
    session.status = "stopped";
    session.reason = "stopped";
    session.expectFrom = null;
    session.stopRequested = false;
    session.pauseRequested = false;
    await saveSession();
    await quiet(session.tabA);
    await quiet(session.tabB);
    return;
  }
  const waitingToRecover = session.hopCount >= session.maxHops && session.attemptedFiles.length > 0 && !session.recoveryRetries;
  if (session.hopCount >= session.maxHops && !waitingToRecover) {
    session.status = "stopped";
    session.reason = "hop-limit";
    session.expectFrom = null;
    session.pauseRequested = false;
    await saveSession();
    await quiet(session.tabA);
    await quiet(session.tabB);
    return;
  }

  session.expectFrom = destId;
  if (session.pauseRequested) {
    session.status = "paused";
    session.reason = "paused";
    session.pauseRequested = false;
    await saveSession();
    return;
  }

  session.status = "watching";
  session.reason = "";
  await saveSession();
}

async function processStable(tabId, previous, current) {
  if (tabId !== session.tabA && tabId !== session.tabB) return;
  if (session.status === "sending" || session.status === "stopped" || session.status === "idle") return;
  if (session.status === "needs-mark") return;
  if (session.expectFrom && session.expectFrom !== tabId) return;

  const reply = extractNewReply(previous, current, session.insertedByTab[tabId] || "");
  if (session.status === "paused") {
    if (reply) {
      session.pendingStable = { tabId, previous, current };
      await saveSession();
    }
    return;
  }
  if (!reply || handling) return;

  const recovery = planRecovery({
    reply,
    attemptedFiles: session.attemptedFiles || [],
    priorLimitations: session.heldLimitations || [],
    retries: session.recoveryRetries || 0,
    originalText: session.recoveryOriginal || ""
  });
  if (recovery.action === "resend" || recovery.action === "resend-text") {
    handling = true;
    session.recoveryRetries += 1;
    try {
      await deliver(tabId, otherTab(tabId), session.recoveryOriginal, {
        files: recovery.files,
        limitations: recovery.limitations,
        message: recovery.message,
        countsAsHop: false
      });
    } finally {
      handling = false;
    }
    return;
  }
  if (recovery.action === "stop") {
    session.status = "stopped";
    session.reason = recovery.reason;
    session.pendingStable = null;
    session.attemptedFiles = [];
    carriedFiles = [];
    await saveSession();
    await quiet(session.tabA);
    await quiet(session.tabB);
    return;
  }

  if (!reply || handling) return;

  handling = true;
  try {
    const dest = otherTab(tabId);
    let composerText = "";
    try {
      const query = await sendToTab(dest, { type: "query" });
      composerText = query?.composerText || "";
    } catch (error) {
      session.status = "stopped";
      session.reason = "tab-closed";
      await saveSession();
      return;
    }

    const decision = evaluateHandoff({
      reply,
      lastForwarded: session.lastForwarded,
      hopCount: session.hopCount,
      maxHops: session.maxHops,
      composerText,
      paused: false,
      stopped: session.stopRequested
    });

    if (decision.action === "wait") return;
    if (decision.action === "stop") {
      session.status = "stopped";
      session.reason = decision.reason;
      session.pendingStable = null;
      await saveSession();
      await quiet(session.tabA);
      await quiet(session.tabB);
      return;
    }

    await deliver(dest, tabId, decision.text);
  } finally {
    handling = false;
  }
}

async function tabsShareMarks() {
  if (!session.tabA || !session.tabB) return false;
  const [first, second] = await Promise.all([marksFor(session.tabA), marksFor(session.tabB)]);
  return Boolean(first.messages && first.composer && second.messages && second.composer);
}

async function onMarked(tab, kind, selector) {
  if (!tab?.url || !selector) return;
  const origin = new URL(tab.url).origin;
  const data = await chrome.storage.local.get(MARKS_KEY);
  const marks = data[MARKS_KEY] || {};
  marks[origin] = { ...(marks[origin] || {}), [kind]: selector };
  await chrome.storage.local.set({ [MARKS_KEY]: marks });
  if (!marks[origin].messages || !marks[origin].composer) return;
  if (!(await tabsShareMarks())) return;

  await arm(session.tabA);
  await arm(session.tabB);

  if (session.pendingText && session.pendingDest) {
    const dest = session.pendingDest;
    const text = session.pendingText;
    const source = otherTab(dest);
    session.status = "watching";
    session.reason = "";
    await deliver(dest, source, text, pendingPrepared);
    return;
  }

  if (session.status === "needs-mark") {
    session.status = "watching";
    session.reason = "";
    await saveSession();
  }
}

async function onPageEvent(message, tab) {
  if (!tab?.id) return { ok: false };
  if (message.event === "stable") {
    await processStable(tab.id, message.previous || "", message.current || "");
    return { ok: true };
  }
  if (message.event === "marked") {
    await onMarked(tab, message.kind, message.selector);
    return { ok: true, state: publicState() };
  }
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const run = async () => {
    await whenReady();
    if (!message || typeof message !== "object") return { ok: false, error: "Empty message." };
    if (message.type === "getState") return { ok: true, state: publicState() };
    if (message.type === "link") return link(message);
    if (message.type === "pause") return pause();
    if (message.type === "resume") return resume();
    if (message.type === "stop") return stop();
    if (message.type === "pickBoxes") return pickBoxes();
    if (message.type === "pageEvent") return onPageEvent(message, sender.tab);
    return { ok: false, error: "Unknown command." };
  };

  run().then(sendResponse).catch((error) => sendResponse(fail(error)));
  return true;
});

chrome.action.onClicked.addListener(() => {
  chrome.runtime.openOptionsPage();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  whenReady().then(async () => {
    if (tabId !== session.tabA && tabId !== session.tabB) return;
    if (session.status === "idle" || session.status === "stopped") return;
    const survivor = tabId === session.tabA ? session.tabB : session.tabA;
    session.status = "stopped";
    session.reason = "tab-closed";
    await saveSession();
    await quiet(survivor);
  });
});

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  whenReady().then(async () => {
    if (tabId !== session.tabA && tabId !== session.tabB) return;
    if (session.status === "idle" || session.status === "stopped") return;

    let changed = false;
    if (info.title && tab.title) {
      if (tabId === session.tabA && session.tabATitle !== tab.title) {
        session.tabATitle = tab.title;
        changed = true;
      }
      if (tabId === session.tabB && session.tabBTitle !== tab.title) {
        session.tabBTitle = tab.title;
        changed = true;
      }
    }
    if (tab.url && /^https?:\/\//i.test(tab.url)) {
      if (tabId === session.tabA && session.tabAUrl !== tab.url) {
        session.tabAUrl = tab.url;
        changed = true;
      }
      if (tabId === session.tabB && session.tabBUrl !== tab.url) {
        session.tabBUrl = tab.url;
        changed = true;
      }
    }
    if (changed) await saveSession();

    if (info.status === "complete") {
      try {
        await chrome.tabs.sendMessage(tabId, { type: "ping" });
      } catch (error) {
        await inject(tabId);
        await arm(tabId);
      }
    }
    if (changed || info.status === "complete") await paintPairMarks();
  });
});

whenReady();
