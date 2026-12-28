import assert from "node:assert/strict";
import { stdin } from "node:process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";

const originalConfigHome = process.env.XDG_CONFIG_HOME;
const originalKey = process.env.OPENROUTER_API_KEY;
const originalFetch = globalThis.fetch;
const originalIterator = stdin[Symbol.asyncIterator];
process.env.XDG_CONFIG_HOME = join(tmpdir(), `openroutercli-test-${process.pid}`);
process.env.OPENROUTER_API_KEY = "fake-test-key";

const { APIError } = await import("../src/api.js");
const { readStdinText } = await import("../src/args.js");
const { chatCommand } = await import("../src/commands/chat.js");
const { messagesCommand, responsesCommand } = await import("../src/commands/messages.js");
const { requestCommand } = await import("../src/commands/request.js");
const { rerankCommand } = await import("../src/commands/rerank.js");
const { batchesCommand } = await import("../src/commands/batches.js");

after(() => {
  if (originalConfigHome === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = originalConfigHome;
  if (originalKey === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = originalKey;
  globalThis.fetch = originalFetch;
  stdin[Symbol.asyncIterator] = originalIterator;
});

function setStdinChunks(chunks) {
  stdin[Symbol.asyncIterator] = async function* () {
    for (const chunk of chunks) yield chunk;
  };
}

function splitAccent(before, after) {
  return [
    Buffer.concat([Buffer.from(before), Buffer.from([0xc3])]),
    Buffer.concat([Buffer.from([0xa9]), Buffer.from(after)]),
  ];
}

function mockResponse(body, contentType = "application/json") {
  globalThis.fetch = async () =>
    new Response(body, { status: 200, headers: { "Content-Type": contentType } });
}

function isApiError(error) {
  return error instanceof APIError && error.exitCode === 2;
}

// Commands print their result to stdout (and notes to stderr); collect both
// into sink instead of the test output. Command output is always a string;
// Buffers pass through, since `node --test` reports from this process over
// stdout as serialized Buffers.
async function muted(run, sink = {}) {
  sink.stdout = "";
  sink.stderr = "";
  const writes = { stdout: process.stdout.write, stderr: process.stderr.write };
  for (const name of ["stdout", "stderr"]) {
    process[name].write = function (chunk, ...rest) {
      if (typeof chunk !== "string") return writes[name].call(this, chunk, ...rest);
      sink[name] += chunk;
      return true;
    };
  }
  try {
    return await run();
  } finally {
    process.stdout.write = writes.stdout;
    process.stderr.write = writes.stderr;
  }
}

test("split UTF-8 bytes survive every piped text request path", async () => {
  setStdinChunks(splitAccent("h", "!"));
  assert.equal(await readStdinText(), "hé!");

  let sent;
  globalThis.fetch = async (_url, options) => {
    sent = JSON.parse(options.body);
    return new Response(
      '{"choices":[{"message":{"content":"ok"},"finish_reason":"stop"}],"results":[]}',
      { status: 200 },
    );
  };

  setStdinChunks(splitAccent("h", "!"));
  assert.equal(await muted(() => chatCommand(["--model", "test/model", "--no-stream"])), 0);
  assert.equal(sent.messages[0].content, "hé!");

  setStdinChunks(splitAccent("h", "!"));
  assert.equal(await muted(() => messagesCommand(["--model", "test/model", "--no-stream"])), 0);
  assert.equal(sent.messages[0].content, "hé!");

  setStdinChunks(splitAccent('{"text":"h', '!"}'));
  assert.equal(await muted(() => requestCommand(["POST", "/test", "--body", "-"])), 0);
  assert.equal(sent.text, "hé!");

  setStdinChunks(splitAccent("h", "!\n"));
  assert.equal(
    await muted(() => rerankCommand(["--model", "test/model", "--query", "q", "--docs-file", "-"])),
    0,
  );
  assert.deepEqual(sent.documents, ["hé!"]);
});

test("generation commands reject HTTP 200 error bodies", async () => {
  setStdinChunks([]);
  mockResponse('{"error":{"code":402,"message":"Insufficient credits"}}');
  await assert.rejects(
    muted(() => chatCommand(["hi", "--model", "test/model", "--no-stream"])),
    isApiError,
  );

  mockResponse('{"type":"error","error":{"message":"Insufficient credits"}}');
  await assert.rejects(
    muted(() => messagesCommand(["--body", '{"model":"test/model","messages":[]}', "--no-stream"])),
    isApiError,
  );

  mockResponse('{"status":"failed","error":{"message":"Provider disconnected"}}');
  await assert.rejects(
    muted(() => responsesCommand(["--body", '{"model":"test/model","input":"hi"}', "--no-stream"])),
    isApiError,
  );
});

test("response.failed streams fail and completed streams succeed", async () => {
  const args = ["--body", '{"model":"test/model","input":"hi"}', "--stream"];
  mockResponse(
    'data: {"type":"response.failed","response":{"status":"failed","error":{"message":"Provider disconnected"}}}\n\n',
    "text/event-stream",
  );
  await assert.rejects(
    muted(() => responsesCommand(args)),
    isApiError,
  );

  mockResponse(
    'data: {"type":"response.completed","response":{"status":"completed","error":null}}\n\n',
    "text/event-stream",
  );
  assert.equal(await muted(() => responsesCommand(args)), 0);
});

test("batch wait stops at its deadline before another poll", async () => {
  let polls = 0;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        id: "batch-test",
        status: ++polls === 1 ? "in_progress" : "completed",
        request_counts: { completed: 0, failed: 0, total: 1 },
      }),
      { status: 200 },
    );
  await assert.rejects(
    muted(() => batchesCommand(["wait", "batch-test", "--timeout", "0.02", "--interval", "0.05"])),
    /timeout waiting for batch/,
  );
  assert.equal(polls, 1);
});

test("batch wait reports a completed poll even past its deadline", async () => {
  globalThis.fetch = async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
    return new Response(
      JSON.stringify({
        id: "batch-test",
        status: "completed",
        request_counts: { completed: 1, failed: 0, total: 1 },
      }),
      { status: 200 },
    );
  };
  assert.equal(await muted(() => batchesCommand(["wait", "batch-test", "--timeout", "0.02"])), 0);
});

test("batch wait aborts a hung poll at its deadline", async () => {
  globalThis.fetch = (_url, options) =>
    new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(options.signal.reason));
    });
  await assert.rejects(
    muted(() => batchesCommand(["wait", "batch-test", "--timeout", "0.02"])),
    /timeout waiting for batch/,
  );
});

test("HTTP 200 alignment blocks keep the alignment hint", async () => {
  mockResponse(
    JSON.stringify({
      error: {
        code: 403,
        message: "Blocked by alignment",
        metadata: { alignment: { calls: [{ call: 1, outcome: "blocked" }] } },
      },
    }),
  );
  const sink = {};
  await assert.rejects(
    muted(() => chatCommand(["hi", "--model", "test/model", "--no-stream"]), sink),
    isApiError,
  );
  assert.match(sink.stderr, /alignment: blocked - call 1 blocked/);
});

test("messages and responses keep the alignment hint on HTTP 200 blocks", async () => {
  const blocked = JSON.stringify({
    error: {
      code: 403,
      message: "Blocked by alignment",
      metadata: { alignment: { calls: [{ call: 1, outcome: "blocked" }] } },
    },
  });
  const runs = [
    () => messagesCommand(["--body", '{"model":"test/model","messages":[]}', "--no-stream"]),
    () => responsesCommand(["--body", '{"model":"test/model","input":"hi"}', "--no-stream"]),
  ];
  for (const run of runs) {
    mockResponse(blocked);
    const sink = {};
    await assert.rejects(muted(run, sink), isApiError);
    assert.match(sink.stderr, /alignment: blocked - call 1 blocked/);
  }
});

test("failed responses with a null error get a short message", async () => {
  mockResponse(
    JSON.stringify({ id: "resp-1", status: "failed", error: null, pad: "x".repeat(500) }),
  );
  await assert.rejects(
    muted(() => responsesCommand(["--body", '{"model":"test/model","input":"hi"}', "--no-stream"])),
    (error) =>
      isApiError(error) && /failed \(resp-1\)/.test(error.message) && error.message.length < 300,
  );
});

test("piped stdin drops a leading UTF-8 BOM", async () => {
  setStdinChunks([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{"text":"hi"}')]);
  assert.equal(await readStdinText(), '{"text":"hi"}');

  let sent;
  globalThis.fetch = async (_url, options) => {
    sent = JSON.parse(options.body);
    return new Response("{}", { status: 200 });
  };
  setStdinChunks([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{"text":"hi"}')]);
  assert.equal(await muted(() => requestCommand(["POST", "/test", "--body", "-"])), 0);
  assert.deepEqual(sent, { text: "hi" });
});

test("speech --separate-tracks sends one audio ref and saves each track", async () => {
  const { speechCommand } = await import("../src/commands/speech.js");
  const { readFile, mkdtemp } = await import("node:fs/promises");
  const dir = await mkdtemp(join(tmpdir(), "or-tracks-"));
  setStdinChunks([]);
  let sent;
  globalThis.fetch = async (_url, init) => {
    sent = JSON.parse(init.body);
    return new Response(
      JSON.stringify({
        tracks: [
          { type: "speaker", description: "speech", media_type: "audio/mpeg", audio: "aGk=" },
          { type: "bgm", description: "music", media_type: "audio/mpeg", url: "https://x/u" },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  const sink = {};
  await muted(
    () =>
      speechCommand([
        "speech in one track",
        "-m",
        "test/tts",
        "--ref",
        "https://example.com/a.mp3",
        "--separate-tracks",
        "-o",
        join(dir, "clip.mp3"),
      ]),
    sink,
  );
  assert.equal(sent.separate_tracks, true);
  assert.equal(sent.input_references.length, 1);
  assert.equal((await readFile(join(dir, "clip-1-speaker.mp3"))).toString(), "hi");
  assert.match(sink.stdout, /https:\/\/x\/u/);

  await assert.rejects(
    muted(() => speechCommand(["split", "-m", "test/tts", "--separate-tracks"])),
    /exactly one --ref/,
  );
});

test("keys --tag builds key/value tags and --clear-tags sends an empty list", async () => {
  const { keysCommand, parseTags } = await import("../src/commands/keys.js");
  assert.deepEqual(parseTags(["team:billing,beta", "env:a:b"]), [
    { key: "team", value: "billing" },
    { key: "beta" },
    { key: "env", value: "a:b" },
  ]);
  assert.throws(() => parseTags(["a,b,c,d,e,f"]), /at most 5/);
  const prev = process.env.OPENROUTER_MANAGEMENT_KEY;
  process.env.OPENROUTER_MANAGEMENT_KEY = "fake-mgmt-key";
  try {
    let sent;
    globalThis.fetch = async (url, init) => {
      sent = { url: String(url), body: init.body && JSON.parse(init.body) };
      return new Response('{"data":[]}', {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };
    await muted(() => keysCommand(["update", "abc", "--clear-tags"]));
    assert.deepEqual(sent.body.tags, []);
    await muted(() => keysCommand(["list", "--tag", "team:billing"]));
    assert.match(sent.url, /tag=team%3Abilling/);
  } finally {
    if (prev === undefined) delete process.env.OPENROUTER_MANAGEMENT_KEY;
    else process.env.OPENROUTER_MANAGEMENT_KEY = prev;
  }
});

test("feedback sends the schema fields, and --anonymous sends no key", async () => {
  const { feedbackCommand } = await import("../src/commands/feedback.js");
  let sent;
  globalThis.fetch = async (url, init) => {
    sent = { url: String(url), headers: init.headers, body: JSON.parse(init.body) };
    return new Response('{"data":{"success":true,"feedback_item_id":"abc"}}', { status: 200 });
  };
  const args = ["--type", "friction", "--impact", "none", "--summary", " No filter ", "--details"];
  const sink = {};
  await muted(() => feedbackCommand([...args, "I expected one.", "--other-type", "ui"]), sink);
  assert.match(sent.url, /\/feedback$/);
  assert.equal(sent.headers.Authorization, "Bearer fake-test-key");
  assert.equal(sent.body.summary, "No filter");
  assert.equal(sent.body.other_type, "ui");
  assert.match(sent.body.submission_id, /^[0-9a-f-]{36}$/);
  assert.match(sink.stdout, /abc/);

  await muted(() => feedbackCommand([...args, "x", "--anonymous"]));
  assert.equal(sent.headers.Authorization, undefined);

  sent = undefined;
  await assert.rejects(feedbackCommand([...args, "x".repeat(2181)]), /longer than 2180/);
  await assert.rejects(feedbackCommand(["--type", "rant"]), /Invalid --type/);
  assert.equal(sent, undefined);
});
