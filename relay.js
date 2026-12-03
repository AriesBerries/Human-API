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
    message: withFileNote(reply || "Reply from tab A.", limitations)
  };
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
