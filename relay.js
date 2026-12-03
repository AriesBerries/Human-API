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
  if (value === null) return null;
  const raw = typeof value === "string" ? value.trim() : value;
  if (raw === "" || raw === undefined) return 20;
  const n = Number(raw);
  if (!Number.isFinite(n)) return 20;
  if (n <= 0) return null;
  return Math.max(1, Math.round(n));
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

const STANDARD_EXTENSIONS = new Set([
  "md",
  "markdown",
  "txt",
  "pdf",
  "csv",
  "json",
  "html",
  "htm",
  "doc",
  "docx",
  "rtf",
  "xls",
  "xlsx",
  "ods",
  "ppt",
  "pptx",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "zip"
]);

export function fileExtension(nameOrHref) {
  const clean = String(nameOrHref || "").split("?")[0].split("#")[0];
  const base = decodeURIComponent(clean.split("/").pop() || "");
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

function fileRank(ext) {
  if (ext === "md" || ext === "markdown") return 0;
  if (ext === "txt") return 1;
  return 2;
}

export function planFileHandoff(files) {
  const attach = [];
  const limitations = [];
  for (const file of files || []) {
    const name = String(file?.name || "file").trim() || "file";
    if (!file?.downloadable) {
      limitations.push({
        name,
        reason: "Not a standard download. The page showed a file but did not offer a link."
      });
      continue;
    }
    const ext = fileExtension(name) || fileExtension(file.href);
    if (!STANDARD_EXTENSIONS.has(ext)) {
      limitations.push({
        name,
        reason: "Not a standard file format. Human API leaves it behind."
      });
      continue;
    }
    attach.push({ ...file, name, ext });
  }
  attach.sort((a, b) => fileRank(a.ext) - fileRank(b.ext) || a.name.localeCompare(b.name));
  for (const extra of attach.slice(3)) {
    limitations.push({
      name: extra.name,
      reason: "Left behind so a markdown file can go first. Only three files are passed."
    });
  }
  return { attach: attach.slice(0, 3), limitations };
}

export function limitationNote(limitations) {
  if (!limitations?.length) return "";
  const lines = limitations.map((item) => `- **${item.name}** — ${item.reason}`);
  return [
    "",
    "## File limitation",
    "",
    "Human API passes a real download when it is a standard file. Markdown is preferred when one is available. These files were not passed:",
    "",
    ...lines
  ].join("\n");
}

export function withFileNote(reply, limitations) {
  const note = limitationNote(limitations);
  const body = String(reply || "").trim();
  if (!note) return body;
  return `${body}\n\n${note.trim()}`;
}

const MIME_BY_EXTENSION = {
  md: "text/markdown",
  markdown: "text/markdown",
  txt: "text/plain",
  pdf: "application/pdf",
  csv: "text/csv",
  json: "application/json",
  html: "text/html",
  htm: "text/html",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  zip: "application/zip"
};

export function mimeForExtension(ext) {
  return MIME_BY_EXTENSION[String(ext || "").toLowerCase()] || "application/octet-stream";
}

export function destinationAcceptsFile(file, accept) {
  const raw = String(accept || "").trim().toLowerCase();
  if (!raw || raw === "*" || raw === "*/*") return true;
  const ext = fileExtension(file?.name) || fileExtension(file?.href);
  const declared = String(file?.mime || "").toLowerCase();
  const mime = declared && declared !== "application/octet-stream" ? declared : mimeForExtension(ext);
  const tokens = raw.split(",").map((token) => token.trim()).filter(Boolean);
  if (!tokens.length) return true;
  return tokens.some((token) => {
    if (token === "*" || token === "*/*") return true;
    if (token.startsWith(".")) return token.slice(1) === ext;
    if (token.endsWith("/*")) return mime.startsWith(token.slice(0, -1));
    if (token.includes("/")) return token === mime;
    return token === ext;
  });
}

function formatRejectionReason(file, acceptedNames) {
  const ext = fileExtension(file?.name);
  const label = ext ? `.${ext}` : "this format";
  if (acceptedNames.length === 1) {
    return `The next chat does not accept ${label}. This file was identified and held back. ${acceptedNames[0]} was still passed.`;
  }
  if (acceptedNames.length > 1) {
    return `The next chat does not accept ${label}. This file was identified and held back. Still passed: ${acceptedNames.join(", ")}.`;
  }
  return `The next chat does not accept ${label}. This file was identified and held back. No file in an accepted format was left to pass.`;
}

export function partitionDestinationFiles(files, accept) {
  const attach = [];
  const rejected = [];
  for (const file of files || []) {
    if (destinationAcceptsFile(file, accept)) attach.push(file);
    else rejected.push(file);
  }
  const acceptedNames = attach.map((file) => file.name);
  return {
    attach,
    limitations: rejected.map((file) => ({
      name: file.name,
      reason: formatRejectionReason(file, acceptedNames)
    }))
  };
}

export function simulateAutoTab({ sourceFiles, destinationAccept, reply }) {
  const plan = planFileHandoff(sourceFiles);
  const prepared = plan.attach.map((file) => ({
    ...file,
    mime: file.mime || mimeForExtension(file.ext)
  }));
  const split = partitionDestinationFiles(prepared, destinationAccept);
  const limitations = [...plan.limitations, ...split.limitations];
  return {
    tabA: "A",
    tabB: "B",
    attached: split.attach.map((file) => file.name),
    heldBack: limitations.map((item) => item.name),
    rejectedByDestination: split.limitations.map((item) => item.name),
    limitations,
    message: withFileNote(reply || "Reply from tab A.", limitations)
  };
}

const REJECTION_CUES = [
  "reject",
  "not supported",
  "unsupported",
  "not allowed",
  "invalid file",
  "invalid format",
  "won't open",
  "will not open",
  "unable to upload",
  "unable to read",
  "could not upload",
  "couldn't upload",
  "failed to upload",
  "upload failed",
  "does not accept",
  "doesn't accept",
  "cannot accept",
  "can't accept",
  "do not accept",
  "don't accept",
  "does not support",
  "doesn't support",
  "cannot read",
  "can't read",
  "too large"
];

export function mentionsFileName(text, name) {
  const haystack = String(text || "");
  const needle = String(name || "").trim();
  if (!needle) return false;
  const lowerHaystack = haystack.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  let from = 0;
  while (from < lowerHaystack.length) {
    const at = lowerHaystack.indexOf(lowerNeedle, from);
    if (at < 0) return false;
    const before = at === 0 ? "" : haystack[at - 1];
    const afterAt = at + needle.length;
    const after = haystack[afterAt] || "";
    const beforeOk = !before || !/[A-Za-z0-9_.-]/.test(before);
    let afterOk = !after || /[\s,;:)'"\]>]/.test(after);
    if (!afterOk && after === ".") {
      const next = haystack[afterAt + 1] || "";
      afterOk = !next || /[\s,;:)'"\]>]/.test(next);
    }
    if (beforeOk && afterOk) return true;
    from = at + 1;
  }
  return false;
}

export function classifyFileRejection(reply, attemptedFiles) {
  const files = Array.isArray(attemptedFiles) ? attemptedFiles.filter((file) => file?.name) : [];
  const text = String(reply || "");
  const lower = text.toLowerCase();
  const cue = REJECTION_CUES.some((phrase) => lower.includes(phrase));
  if (!cue || !files.length) return { rejected: [], passing: files.slice() };

  const named = files.filter((file) => mentionsFileName(text, file.name));
  const rejectsAll = /\b(all|every|each) files?\b/i.test(text) || /\bnone of (the |these )?files\b/i.test(text);
  let rejected = named;
  if (!rejected.length && (rejectsAll || files.length === 1)) rejected = files.slice();
  const rejectedNames = new Set(rejected.map((file) => file.name.toLowerCase()));
  return {
    rejected,
    passing: files.filter((file) => !rejectedNames.has(file.name.toLowerCase()))
  };
}

function recoveryReason(file, passingNames) {
  if (passingNames.length === 1) {
    return `The other chat rejected this file after it was sent. The handoff started over without it. ${passingNames[0]} was sent again.`;
  }
  if (passingNames.length > 1) {
    return `The other chat rejected this file after it was sent. The handoff started over without it. Sent again: ${passingNames.join(", ")}.`;
  }
  return "The other chat rejected this file after it was sent. The handoff started over with the text only. No file was left that this chat will pass.";
}

export function planRecovery({ reply, attemptedFiles, priorLimitations, retries, originalText }) {
  const attempt = Array.isArray(attemptedFiles) ? attemptedFiles : [];
  const classified = classifyFileRejection(reply, attempt);
  if (!classified.rejected.length) {
    return {
      action: "forward",
      reason: "not-a-file-rejection",
      files: attempt,
      rejected: [],
      limitations: priorLimitations || [],
      message: String(reply || "").trim()
    };
  }
  if ((retries || 0) >= 1) {
    return {
      action: "stop",
      reason: "recovery-limit",
      files: [],
      rejected: classified.rejected.map((file) => file.name),
      limitations: priorLimitations || [],
      message: String(originalText || "").trim()
    };
  }
  const passingNames = classified.passing.map((file) => file.name);
  const limitations = [
    ...(priorLimitations || []),
    ...classified.rejected.map((file) => ({
      name: file.name,
      reason: recoveryReason(file, passingNames)
    }))
  ];
  return {
    action: classified.passing.length ? "resend" : "resend-text",
    reason: "recovered",
    files: classified.passing,
    rejected: classified.rejected.map((file) => file.name),
    limitations,
    message: withFileNote(originalText || "", limitations)
  };
}

export function simulateAccidentalRecovery({
  sourceFiles,
  destinationAccept,
  agentReply,
  originalText,
  secondReply
}) {
  const first = simulateAutoTab({ sourceFiles, destinationAccept, reply: originalText });
  const byName = new Map((sourceFiles || []).map((file) => [file.name, file]));
  const attempted = first.attached.map((name) => ({ ...(byName.get(name) || {}), name }));
  const recovery = planRecovery({
    reply: agentReply,
    attemptedFiles: attempted,
    priorLimitations: first.limitations,
    retries: 0,
    originalText
  });
  const followUp = secondReply
    ? planRecovery({
        reply: secondReply,
        attemptedFiles: recovery.files,
        priorLimitations: recovery.limitations,
        retries: recovery.action === "resend" || recovery.action === "resend-text" ? 1 : 0,
        originalText
      })
    : null;
  return { first, recovery, followUp };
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
  const limit = clampMaxHops(maxHops);
  if (limit != null && hopCount >= limit) return { action: "stop", reason: "hop-limit" };
  if (paused) return { action: "wait", reason: "paused" };

  const next = normalize(reply);
  if (!next || isNoise(next)) return { action: "wait", reason: "no-reply" };
  if (next === normalize(lastForwarded)) return { action: "stop", reason: "duplicate" };
  if (composerBlocksSend(composerText)) return { action: "stop", reason: "dirty-composer" };
  return { action: "forward", reason: "ready", text: String(reply).trim() };
}
