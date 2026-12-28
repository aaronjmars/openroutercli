import { setJsonMode, setQuiet, outln } from "./output.js";
import { loginCommand, logoutCommand } from "./commands/login.js";
import { whoamiCommand, creditsCommand, activityCommand } from "./commands/account.js";
import { modelsCommand, providersCommand } from "./commands/models.js";
import { chatCommand, completeCommand } from "./commands/chat.js";
import { embedCommand } from "./commands/embed.js";
import { rerankCommand } from "./commands/rerank.js";
import { speechCommand } from "./commands/speech.js";
import { transcribeCommand } from "./commands/transcribe.js";
import { videoCommand } from "./commands/video.js";
import { imageCommand } from "./commands/image.js";
import { messagesCommand, responsesCommand } from "./commands/messages.js";
import { generationCommand } from "./commands/generation.js";
import { feedbackCommand } from "./commands/feedback.js";
import { keysCommand } from "./commands/keys.js";
import { byokCommand } from "./commands/byok.js";
import { filesCommand } from "./commands/files.js";
import { presetsCommand } from "./commands/presets.js";
import { requestCommand } from "./commands/request.js";
import { guardrailsCommand } from "./commands/guardrails.js";
import { workspacesCommand } from "./commands/workspaces.js";
import { orgCommand, zdrCommand, authCodeCommand } from "./commands/misc.js";
import {
  analyticsCommand,
  benchmarksCommand,
  classificationsCommand,
  datasetsCommand,
} from "./commands/data.js";
import { decisionsCommand, systemoneCommand } from "./commands/decisions.js";
import { extractionsCommand } from "./commands/extractions.js";
import { batchesCommand } from "./commands/batches.js";
import { toolsCommand } from "./commands/tools.js";
import { observabilityCommand } from "./commands/observability.js";
import { containersCommand } from "./commands/containers.js";
import { DEFAULT_BASE_URL } from "./config.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const pkgPath = join(dirname(fileURLToPath(import.meta.url)), "..", "package.json");
const VERSION = JSON.parse(readFileSync(pkgPath, "utf8")).version;

const COMMANDS = {
  login: loginCommand,
  logout: logoutCommand,
  whoami: whoamiCommand,
  credits: creditsCommand,
  activity: activityCommand,
  models: modelsCommand,
  providers: providersCommand,
  chat: chatCommand,
  complete: completeCommand,
  embed: embedCommand,
  rerank: rerankCommand,
  speech: speechCommand,
  tts: speechCommand,
  transcribe: transcribeCommand,
  stt: transcribeCommand,
  video: videoCommand,
  image: imageCommand,
  images: imageCommand,
  messages: messagesCommand,
  responses: responsesCommand,
  generation: generationCommand,
  feedback: feedbackCommand,
  presets: presetsCommand,
  keys: keysCommand,
  byok: byokCommand,
  files: filesCommand,
  guardrails: guardrailsCommand,
  workspaces: workspacesCommand,
  org: orgCommand,
  zdr: zdrCommand,
  "auth-code": authCodeCommand,
  analytics: analyticsCommand,
  benchmarks: benchmarksCommand,
  classifications: classificationsCommand,
  datasets: datasetsCommand,
  decisions: decisionsCommand,
  decision: decisionsCommand,
  systemone: systemoneCommand,
  extract: extractionsCommand,
  extractions: extractionsCommand,
  batches: batchesCommand,
  batch: batchesCommand,
  tools: toolsCommand,
  observability: observabilityCommand,
  obs: observabilityCommand,
  containers: containersCommand,
  request: requestCommand,
};

const HELP = `openrouter - CLI for the OpenRouter API

Usage:
  openrouter <command> [options]

Auth:
  login                  OAuth PKCE login (or pass --key sk-or-... to save manually)
  login --management     Save a management/provisioning key (dashboard-only;
                         required for \`keys\` and \`activity\`)
  logout [--management]  Remove the stored user key, management key, or both (--all)
  whoami [--management]  Show the active key(s) (label, limits, usage, type)

Inference:
  chat [prompt...]       Chat completion (interactive REPL when run with no args in a TTY)
  complete [prompt...]   Alias for chat
  messages [prompt...]   Anthropic-compatible /messages endpoint
  responses [prompt...]  OpenAI-compatible /responses endpoint
  embed [text...]        Embeddings
  rerank --query --doc   Reranking (rerank models: list them)
  speech [text...]       Text to speech (audio out); "speech models" lists TTS models
  transcribe <file>      Speech to text (audio in; transcribe models: list them). Alias: stt
  video <sub>            Video generation jobs (create / get / wait / download / models)
  image <sub>            Image generation (create / models / endpoints). Alias: images
  batches <sub>          Async batch jobs at ~half price (list / create / get / wait /
                         results / cancel / delete). Alias: batch

Discovery:
  models [list|show|endpoints|parameters|count|user]  List models, full model
                                           detail, provider variants, supported
                                           params, count, or your set
  embed models                             List embedding models
  video models                             List video generation models
  image models                             List image generation models
  providers                                List providers (with HQ + datacenters)
  presets <sub>                            list / get / versions / create / delete /
                                           restore (saved config profiles)
  generation <id> [--content]              Generation metadata or content
  generation feedback <id> --category <c>  Report a problem with a generation
  feedback --type --impact --summary --details
                                           Send product feedback to OpenRouter (no key needed)
  tools [list|get]                         Server tools (web_search, web_fetch, datetime...) + engines
  credits                                  Remaining credits
  activity                                 Usage activity (management key)
  benchmarks [options]                     Unified benchmark rankings
  classifications [options]                Task classification market share
  datasets <sub>                           Public usage datasets
  systemone                                System One structured decisions (alias: decisions)
  extract                                  Typed field extraction, alpha (alias: extractions)
  containers <sub>                         Hosted shell output files
  files <sub>                              Workspace files
  zdr                                      Preview Zero-Data-Retention impact

Management (require a management key):
  keys <sub>             list / get / create / update / delete
  byok <sub>             list / get / create / update / delete (provider integrations)
  guardrails <sub>       list / get / create / update / delete / assignments / policies
  workspaces <sub>       list / get / create / update / delete / members / add-members /
                         remove-members / budgets
  observability <sub>    list / get / create / update / delete trace destinations. Alias: obs
  analytics <sub>        meta / query (management key)
  org members            List organization members (org accounts)
  org settings           Show or change organization settings (org accounts)
  auth-code              Mint a PKCE authorization code so a user can claim a key
  request <METHOD> <path>  Raw authenticated request to any endpoint

Global options (work with all commands):
  -k, --key <key>        Use this API key instead of the stored one
      --base-url <url>   Override API base URL (default: ${DEFAULT_BASE_URL})
      --referer <url>    HTTP-Referer header (set as your app's URL)
      --title <name>     X-Title header (your app name; appears on openrouter.ai)
      --categories <csv> X-OpenRouter-Categories attribution (e.g. cli-agent)
      --json             Output JSON (also disables streaming, color, and prompts)
  -q, --quiet            Suppress informational stderr messages
  -V, --version          Print the version
  -h, --help             Show help (use \`openrouter <command> --help\` for command-specific help)

Environment:
  OPENROUTER_API_KEY         Default user key (alias: OPENROUTER_KEY)
  OPENROUTER_MANAGEMENT_KEY  Default management/provisioning key
  OPENROUTER_BASE_URL        Default base URL
  OPENROUTER_REFERER         Default HTTP-Referer
  OPENROUTER_TITLE           Default X-Title / X-OpenRouter-Title
  OPENROUTER_CATEGORIES      Default X-OpenRouter-Categories
  NO_COLOR                   Disable ANSI colors (alias: OPENROUTER_NO_COLOR)
  OPENROUTER_DEBUG=1         Print stack traces on error

Examples:
  openrouter login
  openrouter chat "Hello, world" -m anthropic/claude-sonnet-4.5
  echo "summarize this" | openrouter chat -m openai/gpt-4o-mini --no-stream
  openrouter models --filter claude --json
  openrouter embed -m openai/text-embedding-3-small "hello" "world"
  openrouter request GET /credits

Version: ${VERSION}
`;

function preParseGlobals(argv) {
  // Global flags work in any position. Value-taking globals are moved after
  // the command so `openrouter --key ... chat ...` still dispatches correctly.
  const out = [];
  const globalTail = [];
  const valueGlobals = new Set([
    "--key",
    "-k",
    "--base-url",
    "--referer",
    "--title",
    "--categories",
  ]);
  let json = false;
  let quiet = false;
  let help = false;
  let version = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") json = true;
    else if (a === "-q" || a === "--quiet") quiet = true;
    else if (a === "-V" || a === "--version") version = true;
    else if (valueGlobals.has(a)) {
      globalTail.push(a);
      if (i + 1 < argv.length) globalTail.push(argv[++i]);
    } else if (
      ["--key", "--base-url", "--referer", "--title", "--categories"].some((flag) =>
        a.startsWith(`${flag}=`),
      )
    ) {
      globalTail.push(a);
    } else if (a === "-h" || a === "--help") {
      help = true;
      out.push(a); // forward so subcommand help can also pick it up
    } else out.push(a);
  }
  return { argv: [...out, ...globalTail], json, quiet, help, version };
}

export async function run(argv) {
  const pre = preParseGlobals(argv);
  setJsonMode(pre.json);
  setQuiet(pre.quiet);

  if (pre.version) {
    outln(VERSION);
    return 0;
  }

  if (!pre.argv.length || (pre.help && !pre.argv[0]?.match(/^[a-z]/))) {
    process.stdout.write(HELP);
    return 0;
  }

  const cmd = pre.argv[0];
  const rest = pre.argv.slice(1);
  const handler = COMMANDS[cmd];
  if (!handler) {
    process.stderr.write(`Unknown command: ${cmd}\n\n`);
    process.stdout.write(HELP);
    return safeExit(1);
  }
  const code = await handler(rest);
  if (typeof code === "number") await safeExit(code);
}

function safeExit(code) {
  // Make sure stdout/stderr are flushed before exiting (otherwise large
  // responses piped to jq/etc. get truncated).
  return new Promise((resolve) => {
    let pending = 0;
    const done = () => {
      if (--pending <= 0) {
        process.exit(code);
        resolve();
      }
    };
    for (const stream of [process.stdout, process.stderr]) {
      if (stream && stream.writableLength > 0) {
        pending++;
        stream.write("", done);
      }
    }
    if (pending === 0) {
      process.exit(code);
      resolve();
    }
  });
}
