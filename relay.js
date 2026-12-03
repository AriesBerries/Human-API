const NOISE_EXACT = new Set([
  "stop",
  "copy",
  "retry",
  "regenerate",
  "edit",
  "share",
  "send",
  "thinking",
  "search",
  "sources",
  "like",
  "dislike",
  "more",
  "try again",
  "copied"
]);

export function normalize(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export function clampMaxHops(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 4;
  return Math.min(20, Math.max(1, Math.round(n)));
}

export function isNoise(text) {
  const n = normalize(text).toLowerCase();
  if (!n) return true;
  if (NOISE_EXACT.has(n)) return true;
  if (n.length < 8) return true;
  return false;
}

export function splitBlocks(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
}

export function suffixDelta(previous, current) {
  const prev = String(previous || "").replace(/\r\n/g, "\n");
  const curr = String(current || "").replace(/\r\n/g, "\n");
  if (!curr || curr === prev) return "";
  if (curr.startsWith(prev)) return curr.slice(prev.length).trim();

  let index = 0;
  const limit = Math.min(prev.length, curr.length);
  while (index < limit && prev[index] === curr[index]) index += 1;
  const prefixIsMostOfPrevious = prev.length === 0 || index >= Math.min(prev.length, 20);
  if (curr.length > index && prefixIsMostOfPrevious && index > 0) {
    return curr.slice(index).trim();
  }

  if (prev) {
    const at = curr.lastIndexOf(prev);
    if (at !== -1) return curr.slice(at + prev.length).trim();
  }
  return "";
}

function withoutInsertedEcho(blocks, insertedText) {
  const inserted = normalize(insertedText);
  if (!inserted) return blocks;
  for (let end = 1; end <= blocks.length; end += 1) {
    const chunk = normalize(blocks.slice(0, end).join("\n\n"));
    if (chunk === inserted) return blocks.slice(end);
    if (!inserted.startsWith(chunk)) break;
  }
  return blocks.filter((block) => normalize(block) !== inserted);
}

export function extractNewReply(previousText, currentText, insertedText) {
  const delta = suffixDelta(previousText, currentText);
  if (!delta) return "";

  const blocks = withoutInsertedEcho(splitBlocks(delta), insertedText);
  const reply = blocks.join("\n\n").trim();
  const inserted = normalize(insertedText);
  if (!reply || isNoise(reply)) return "";
  if (inserted && normalize(reply) === inserted) return "";
  return reply;
}

export function composerBlocksSend(composerText) {
  return normalize(composerText).length > 0;
}

export function evaluateHandoff({
  reply,
  lastForwarded,
  hopCount,
  maxHops,
  composerText,
  paused,
  stopped
}) {
  if (stopped) return { action: "stop", reason: "stopped" };
  if (hopCount >= clampMaxHops(maxHops)) return { action: "stop", reason: "hop-limit" };
  if (paused) return { action: "wait", reason: "paused" };

  const next = normalize(reply);
  if (!next || isNoise(next)) return { action: "wait", reason: "no-reply" };
  if (next === normalize(lastForwarded)) return { action: "stop", reason: "duplicate" };
  if (composerBlocksSend(composerText)) return { action: "stop", reason: "dirty-composer" };
  return { action: "forward", reason: "ready", text: String(reply).trim() };
}
