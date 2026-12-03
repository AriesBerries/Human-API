import test from "node:test";
import assert from "node:assert/strict";
import {
  clampMaxHops,
  evaluateHandoff,
  extractNewReply,
  isNoise,
  planFileHandoff,
  planRecovery,
  simulateAccidentalRecovery,
  simulateAutoTab,
  withFileNote
} from "../relay.js";

const ready = {
  lastForwarded: "",
  hopCount: 0,
  maxHops: 4,
  composerText: "",
  paused: false,
  stopped: false
};

test("extracts the new trailing reply", () => {
  const previous = "Old greeting\n\nOld answer";
  const current = `${previous}\n\nWhat time is it?\n\nIt is four in the afternoon.`;
  assert.equal(
    extractNewReply(previous, current, ""),
    "What time is it?\n\nIt is four in the afternoon."
  );
});

test("drops the pasted echo and keeps the reply", () => {
  const previous = "Old thread";
  const inserted = "Please summarize this thread for me in one paragraph.";
  const current = `${previous}\n\n${inserted}\n\nHere is a one paragraph summary of the thread.`;
  assert.equal(
    extractNewReply(previous, current, inserted),
    "Here is a one paragraph summary of the thread."
  );
});

test("ignores a delta that is only the pasted text", () => {
  const previous = "Old thread";
  const inserted = "Please summarize this thread for me.";
  const current = `${previous}\n\n${inserted}`;
  assert.equal(extractNewReply(previous, current, inserted), "");
});

test("keeps a multi-paragraph reply after the echo", () => {
  const previous = "History";
  const inserted = "Write two short paragraphs about rain.";
  const current = `${previous}\n\n${inserted}\n\nRain arrived after lunch.\n\nThe street was shining by evening.`;
  assert.equal(
    extractNewReply(previous, current, inserted),
    "Rain arrived after lunch.\n\nThe street was shining by evening."
  );
});

test("returns nothing when the page text did not grow", () => {
  assert.equal(extractNewReply("Same text", "Same text", ""), "");
  assert.equal(extractNewReply("Longer previous text", "Short", ""), "");
});

test("treats button labels and tiny fragments as noise", () => {
  assert.equal(isNoise("Copy"), true);
  assert.equal(isNoise("Stop"), true);
  assert.equal(isNoise("Yes"), true);
  assert.equal(extractNewReply("Before", "Before\n\nCopy", ""), "");
  assert.equal(isNoise("All set."), false);
});

test("defaults to 20 forwards and keeps going when the limit is lifted", () => {
  assert.equal(clampMaxHops(4.2), 4);
  assert.equal(clampMaxHops(99), 99);
  assert.equal(clampMaxHops(500), 500);
  assert.equal(clampMaxHops("nope"), 20);
  assert.equal(clampMaxHops(""), 20);
  assert.equal(clampMaxHops(0), null);
  assert.equal(clampMaxHops(null), null);

  const blocked = evaluateHandoff({
    ...ready,
    reply: "This reply is long enough to forward.",
    hopCount: 4,
    maxHops: 4
  });
  assert.deepEqual(blocked, { action: "stop", reason: "hop-limit" });

  const allowed = evaluateHandoff({
    ...ready,
    reply: "This reply is long enough to forward.",
    hopCount: 3,
    maxHops: 4
  });
  assert.equal(allowed.action, "forward");

  const overnight = evaluateHandoff({
    ...ready,
    reply: "This reply is long enough to forward.",
    hopCount: 500,
    maxHops: null
  });
  assert.equal(overnight.action, "forward");

  const raised = evaluateHandoff({
    ...ready,
    reply: "This reply is long enough to forward.",
    hopCount: 20,
    maxHops: 500
  });
  assert.equal(raised.action, "forward");
});

test("stops when the next reply repeats the text just sent", () => {
  const reply = "The same paragraph sent a moment ago.";
  const decision = evaluateHandoff({
    ...ready,
    reply,
    lastForwarded: `  ${reply}  `
  });
  assert.deepEqual(decision, { action: "stop", reason: "duplicate" });
});

test("refuses to overwrite a composer that already has text", () => {
  const decision = evaluateHandoff({
    ...ready,
    reply: "A finished reply from the other chat.",
    composerText: "I was still typing this"
  });
  assert.deepEqual(decision, { action: "stop", reason: "dirty-composer" });
});

test("forwards when the other composer is empty", () => {
  const decision = evaluateHandoff({
    ...ready,
    reply: "A finished reply from the other chat.",
    composerText: "   "
  });
  assert.equal(decision.action, "forward");
  assert.equal(decision.text, "A finished reply from the other chat.");
});

test("pause holds a ready reply, and stop ends the loop", () => {
  const reply = "A finished reply from the other chat.";
  assert.equal(evaluateHandoff({ ...ready, reply, paused: true }).action, "wait");
  assert.deepEqual(evaluateHandoff({ ...ready, reply, stopped: true }), {
    action: "stop",
    reason: "stopped"
  });
});

test("waits while a reply is still missing", () => {
  assert.equal(evaluateHandoff({ ...ready, reply: "" }).reason, "no-reply");
  assert.equal(evaluateHandoff({ ...ready, reply: "Copy" }).reason, "no-reply");
});

test("edge cases keep a short or unusual reply from looping", () => {
  assert.equal(extractNewReply("Hello\r\n\r\nThere", "Hello\n\nThere\n\nA longer reply arrived.", ""), "A longer reply arrived.");
  assert.equal(extractNewReply("Before", "Before\n\nYes — 好的, that works.", ""), "Yes — 好的, that works.");
  assert.equal(extractNewReply("Same words here", "Same words", ""), "");
  assert.equal(evaluateHandoff({ ...ready, reply: "A finished reply worth sending.", hopCount: 1, maxHops: 1 }).reason, "hop-limit");
  assert.equal(evaluateHandoff({ ...ready, reply: "A finished reply worth sending.", composerText: "\n\n" }).action, "forward");
  assert.equal(
    evaluateHandoff({ ...ready, reply: "Already sent this exact reply.", lastForwarded: "Already   sent this exact reply." }).reason,
    "duplicate"
  );
});

test("passes a markdown download first and notes files that cannot be passed", () => {
  const plan = planFileHandoff([
    { name: "diagram.png", href: "https://chat.example/diagram.png", downloadable: true },
    { name: "notes.md", href: "https://chat.example/notes.md", downloadable: true },
    { name: "preview.md", href: "", downloadable: false },
    { name: "model.sketch", href: "https://chat.example/model.sketch", downloadable: true }
  ]);
  assert.deepEqual(plan.attach.map((file) => file.name), ["notes.md", "diagram.png"]);
  assert.equal(plan.limitations.length, 2);
  assert.match(plan.limitations[0].reason, /Not a standard download/);
  assert.match(plan.limitations[1].reason, /Not a standard file format/);

  const outbound = withFileNote("Here is the write-up.", plan.limitations);
  assert.match(outbound, /^Here is the write-up\.\n\n## File limitation/);
  assert.match(outbound, /\*\*preview\.md\*\*/);
  assert.match(outbound, /\*\*model\.sketch\*\*/);
  assert.equal(withFileNote("Only text.", []), "Only text.");
});

test("keeps at most three files and prefers markdown when more are available", () => {
  const plan = planFileHandoff([
    { name: "one.pdf", href: "https://chat.example/one.pdf", downloadable: true },
    { name: "two.pdf", href: "https://chat.example/two.pdf", downloadable: true },
    { name: "three.pdf", href: "https://chat.example/three.pdf", downloadable: true },
    { name: "four.md", href: "https://chat.example/four.md", downloadable: true },
    { name: "five.pdf", href: "https://chat.example/five.pdf", downloadable: true }
  ]);
  assert.deepEqual(plan.attach.map((file) => file.name), ["four.md", "five.pdf", "one.pdf"]);
  assert.equal(plan.limitations.length, 2);
  assert.match(plan.limitations[0].reason, /markdown file can go first/);
});

test("auto tab simulation holds back every format the next chat refuses and still passes the rest", () => {
  const result = simulateAutoTab({
    reply: "Here are the files from tab A.",
    destinationAccept: ".md",
    sourceFiles: [
      { name: "diagram.png", href: "https://chat.example/diagram.png", downloadable: true },
      { name: "notes.md", href: "https://chat.example/notes.md", downloadable: true },
      { name: "table.csv", href: "https://chat.example/table.csv", downloadable: true },
      { name: "preview.md", href: "", downloadable: false }
    ]
  });
  assert.deepEqual(result.attached, ["notes.md"]);
  assert.deepEqual(result.rejectedByDestination, ["diagram.png", "table.csv"]);
  assert.ok(result.heldBack.includes("preview.md"));
  assert.match(result.message, /^Here are the files from tab A\.\n\n## File limitation/);
  assert.match(result.message, /\*\*diagram\.png\*\* — The next chat does not accept \.png/);
  assert.match(result.message, /\*\*table\.csv\*\* — The next chat does not accept \.csv/);
  assert.match(result.message, /notes\.md was still passed/);
  assert.match(result.message, /\*\*preview\.md\*\*/);
  assert.doesNotMatch(result.message, /notes\.md\*\* — The next chat does not accept/);
});

test("auto tab names the one file the next chat cannot take", () => {
  const result = simulateAutoTab({
    reply: "One picture came with the note.",
    destinationAccept: "text/markdown,.txt",
    sourceFiles: [
      { name: "notes.md", href: "https://chat.example/notes.md", downloadable: true },
      { name: "photo.jpg", href: "https://chat.example/photo.jpg", downloadable: true }
    ]
  });
  assert.deepEqual(result.attached, ["notes.md"]);
  assert.deepEqual(result.rejectedByDestination, ["photo.jpg"]);
  assert.match(result.message, /\*\*photo\.jpg\*\* — The next chat does not accept \.jpg\. This file was identified and held back\. notes\.md was still passed\./);
});

test("auto tab identifies every file when the next chat accepts none of them", () => {
  const result = simulateAutoTab({
    reply: "Nothing here matches the next chat.",
    destinationAccept: ".png",
    sourceFiles: [
      { name: "notes.md", href: "https://chat.example/notes.md", downloadable: true },
      { name: "data.json", href: "https://chat.example/data.json", downloadable: true }
    ]
  });
  assert.deepEqual(result.attached, []);
  assert.deepEqual(result.rejectedByDestination, ["notes.md", "data.json"]);
  assert.match(result.message, /does not accept \.md/);
  assert.match(result.message, /does not accept \.json/);
  assert.match(result.message, /No file in an accepted format was left to pass/);
});

test("auto tab passes every standard file when the next chat sets no format limit", () => {
  const result = simulateAutoTab({
    destinationAccept: "",
    sourceFiles: [
      { name: "notes.md", href: "https://chat.example/notes.md", downloadable: true },
      { name: "diagram.png", href: "https://chat.example/diagram.png", downloadable: true },
      { name: "model.sketch", href: "https://chat.example/model.sketch", downloadable: true }
    ]
  });
  assert.deepEqual(result.attached, ["notes.md", "diagram.png"]);
  assert.deepEqual(result.rejectedByDestination, []);
  assert.deepEqual(result.heldBack, ["model.sketch"]);
});

test("auto tab lets an image-only chat take pictures and holds the markdown back", () => {
  const result = simulateAutoTab({
    destinationAccept: "image/*",
    sourceFiles: [
      { name: "notes.md", href: "https://chat.example/notes.md", downloadable: true },
      { name: "photo.jpg", href: "https://chat.example/photo.jpg", downloadable: true },
      { name: "diagram.png", href: "https://chat.example/diagram.png", downloadable: true }
    ]
  });
  assert.deepEqual(result.attached, ["diagram.png", "photo.jpg"]);
  assert.deepEqual(result.rejectedByDestination, ["notes.md"]);
  assert.match(result.message, /Still passed: diagram\.png, photo\.jpg/);
});

const sentFiles = [
  { name: "notes.md", href: "https://chat.example/notes.md", downloadable: true },
  { name: "brief.pdf", href: "https://chat.example/brief.pdf", downloadable: true },
  { name: "diagram.png", href: "https://chat.example/diagram.png", downloadable: true },
  { name: "preview.md", href: "", downloadable: false }
];

test("an accidental file is dropped and the handoff starts over with the files that pass", () => {
  const result = simulateAccidentalRecovery({
    originalText: "Here is the write-up.",
    destinationAccept: "",
    sourceFiles: sentFiles,
    agentReply: "I can't accept diagram.png. The other files are fine."
  });
  assert.deepEqual(result.first.attached, ["notes.md", "brief.pdf", "diagram.png"]);
  assert.equal(result.recovery.action, "resend");
  assert.deepEqual(result.recovery.files.map((file) => file.name), ["notes.md", "brief.pdf"]);
  assert.deepEqual(result.recovery.rejected, ["diagram.png"]);
  assert.match(result.recovery.message, /^Here is the write-up\.\n\n## File limitation/);
  assert.match(result.recovery.message, /\*\*diagram\.png\*\* — The other chat rejected this file after it was sent/);
  assert.match(result.recovery.message, /Sent again: notes\.md, brief\.pdf/);
  assert.match(result.recovery.message, /\*\*preview\.md\*\*/);
  assert.equal(result.recovery.message.match(/## File limitation/g).length, 1);
});

test("the one rejected file is named and the markdown file is sent again", () => {
  const result = simulateAccidentalRecovery({
    originalText: "Notes and a picture.",
    destinationAccept: "",
    sourceFiles: [
      { name: "notes.md", href: "https://chat.example/notes.md", downloadable: true },
      { name: "photo.jpg", href: "https://chat.example/photo.jpg", downloadable: true }
    ],
    agentReply: "Upload failed for PHOTO.JPG."
  });
  assert.equal(result.recovery.action, "resend");
  assert.deepEqual(result.recovery.files.map((file) => file.name), ["notes.md"]);
  assert.match(result.recovery.message, /notes\.md was sent again/);
});

test("a rejection of every sent file starts over as text and does not attach them again", () => {
  const result = simulateAccidentalRecovery({
    originalText: "Nothing in this set will open.",
    destinationAccept: "",
    sourceFiles: [
      { name: "notes.md", href: "https://chat.example/notes.md", downloadable: true },
      { name: "diagram.png", href: "https://chat.example/diagram.png", downloadable: true }
    ],
    agentReply: "I cannot accept any of these. None of the files will open."
  });
  assert.equal(result.recovery.action, "resend-text");
  assert.deepEqual(result.recovery.files, []);
  assert.deepEqual(result.recovery.rejected, ["notes.md", "diagram.png"]);
  assert.match(result.recovery.message, /No file was left that this chat will pass/);
});

test("a second rejection stops instead of sending the files again", () => {
  const result = simulateAccidentalRecovery({
    originalText: "Here is the write-up.",
    destinationAccept: "",
    sourceFiles: sentFiles,
    agentReply: "I can't accept diagram.png.",
    secondReply: "I still can't accept notes.md or brief.pdf."
  });
  assert.equal(result.recovery.action, "resend");
  assert.equal(result.followUp.action, "stop");
  assert.equal(result.followUp.reason, "recovery-limit");
  assert.deepEqual(result.followUp.files, []);
  assert.deepEqual(result.followUp.rejected, ["notes.md", "brief.pdf"]);
});

test("a real answer after the restart is forwarded and the recovery note is not sent back", () => {
  const result = simulateAccidentalRecovery({
    originalText: "Here is the write-up.",
    destinationAccept: "",
    sourceFiles: sentFiles,
    agentReply: "I can't accept diagram.png.",
    secondReply: "The write-up is useful. I would keep the name Span."
  });
  assert.equal(result.followUp.action, "forward");
  assert.equal(result.followUp.message, "The write-up is useful. I would keep the name Span.");
  const previous = "Earlier history";
  const current = `${previous}\n\n${result.recovery.message}\n\nThe write-up is useful. I would keep the name Span.`;
  assert.equal(
    extractNewReply(previous, current, result.recovery.message),
    "The write-up is useful. I would keep the name Span."
  );
});

test("an unnamed complaint does not drop files when several were sent", () => {
  const recovery = planRecovery({
    reply: "Something about this upload failed.",
    attemptedFiles: [
      { name: "notes.md" },
      { name: "diagram.png" }
    ],
    priorLimitations: [],
    retries: 0,
    originalText: "Here is the write-up."
  });
  assert.equal(recovery.action, "forward");
  assert.deepEqual(recovery.files.map((file) => file.name), ["notes.md", "diagram.png"]);
});

test("one unnamed rejection starts over without that single file", () => {
  const recovery = planRecovery({
    reply: "Unsupported file.",
    attemptedFiles: [{ name: "photo.jpg" }],
    priorLimitations: [],
    retries: 0,
    originalText: "A picture."
  });
  assert.equal(recovery.action, "resend-text");
  assert.deepEqual(recovery.rejected, ["photo.jpg"]);
});

test("a shorter name does not take a longer file with it", () => {
  const recovery = planRecovery({
    reply: "I can't accept note.md.",
    attemptedFiles: [{ name: "notes.md" }, { name: "note.md" }, { name: "brief.pdf" }],
    priorLimitations: [],
    retries: 0,
    originalText: "Two notes."
  });
  assert.deepEqual(recovery.rejected, ["note.md"]);
  assert.deepEqual(recovery.files.map((file) => file.name), ["notes.md", "brief.pdf"]);
});

test("mentioning a sent file without rejecting it leaves the handoff alone", () => {
  const recovery = planRecovery({
    reply: "diagram.png is the figure I used, and notes.md reads well.",
    attemptedFiles: [{ name: "notes.md" }, { name: "diagram.png" }],
    priorLimitations: [],
    retries: 0,
    originalText: "Here is the write-up."
  });
  assert.equal(recovery.reason, "not-a-file-rejection");
  assert.equal(recovery.action, "forward");
});

test("a two-hop exchange forwards twice and then stops on a repeat", () => {
  const firstPrompt = "What is a good name for a small bridge?";
  const firstReply = "Call it Span. It is short and easy to remember.";
  const secondReply = "Span works. I would use it as the product name.";
  const tabAPrevious = "Earlier note";
  const tabACurrent = `${tabAPrevious}\n\n${firstPrompt}\n\n${firstReply}`;
  const outbound = extractNewReply(tabAPrevious, tabACurrent, "");
  const firstHop = evaluateHandoff({ ...ready, reply: outbound, hopCount: 0 });
  assert.equal(firstHop.action, "forward");

  const tabBPrevious = "Other history";
  const tabBCurrent = `${tabBPrevious}\n\n${outbound}\n\n${secondReply}`;
  const returnReply = extractNewReply(tabBPrevious, tabBCurrent, outbound);
  const secondHop = evaluateHandoff({
    ...ready,
    reply: returnReply,
    hopCount: 1,
    lastForwarded: firstHop.text
  });
  assert.equal(secondHop.action, "forward");
  assert.equal(secondHop.text, secondReply);

  const repeated = evaluateHandoff({
    ...ready,
    reply: secondReply,
    hopCount: 2,
    lastForwarded: secondHop.text
  });
  assert.equal(repeated.reason, "duplicate");
});
