import {
  parseArgs,
  authFromValues,
  numberOption,
  PAGINATION_OPTIONS,
  paginationQuery,
} from "../args.js";
import { api, APIError } from "../api.js";
import { c, isJsonMode, outln, pricePerMillion, printResult, table } from "../output.js";

const ENDPOINT_SORT_FIELDS = ["throughput", "latency", "prompt", "completion", "uptime", "context"];
const MODEL_SORT_FIELDS = [
  "id",
  "name",
  "context",
  "prompt",
  "completion",
  "latency",
  "throughput",
];

// Live p50 latency/throughput per model. The public /models payload carries no
// timings; the rankings page reads this undocumented, keyless feed instead.
const PERFORMANCE_PATH = "/api/frontend/v1/rankings/performance";

// Artificial Analysis index filters: --min-<name>-index / --max-<name>-index (0-100).
const AA_INDEXES = [
  "intelligence",
  "coding",
  "coding-agent",
  "agentic",
  "cyber",
  "decision",
  "economics",
  "engineering",
  "finance-and-accounting",
  "healthcare-and-medical",
  "legal",
  "multilingual",
  "openness",
  "strategy-and-ops",
];
const INDEX_FLAGS = AA_INDEXES.flatMap((name) =>
  ["min", "max"].map((bound) => [
    `${bound}-${name}-index`,
    `${bound}_${name.replaceAll("-", "_")}_index`,
  ]),
);

const PRICE_COLUMN = {
  label: "in/out $/M",
  value: (x) => {
    const p = x.pricing || {};
    return `${pricePerMillion(p.prompt)}/${pricePerMillion(p.completion)}`;
  },
};

// Rankings slugs carry a date stamp ("author/slug-20261118"); catalog ids do
// not ("author/slug"), so matching needs the stamp stripped.
export function baseModelId(id = "") {
  return id.replace(/-\d{8}$/, "");
}

// fetchPerformance reads the keyless rankings feed and returns slug -> p50
// stats. Callers decide when to pay for the extra request.
export async function fetchPerformance(auth) {
  const baseUrl = auth?.baseUrl || "https://openrouter.ai/api/v1";
  const url = new URL(PERFORMANCE_PATH, baseUrl).toString();
  const data = await api("GET", url, { auth, requireAuth: false });
  const byId = new Map();
  for (const row of data?.data || []) {
    const stats = { p50_latency: row.p50_latency, p50_throughput: row.p50_throughput };
    for (const key of [row.slug, row.id, baseModelId(row.slug || "")]) {
      if (key) byId.set(key, stats);
    }
  }
  return byId;
}

export function attachPerformance(rows, byId) {
  return rows.map((m) => {
    const stats =
      byId.get(m.id) ||
      byId.get(baseModelId(m.id)) ||
      byId.get(baseModelId(m.canonical_slug || ""));
    return stats ? { ...m, performance: stats } : m;
  });
}

// Threshold filters drop unmeasured rows: "faster than 300 ms" cannot be
// satisfied by a model we never timed.
export function filterByPerformance(rows, values) {
  const maxLatency = values["max-latency"] == null ? null : Number(values["max-latency"]);
  const minThroughput = values["min-throughput"] == null ? null : Number(values["min-throughput"]);
  return rows.filter((m) => {
    const perf = m.performance;
    if (maxLatency !== null && !(Number.isFinite(maxLatency) && perf?.p50_latency <= maxLatency)) {
      return false;
    }
    if (
      minThroughput !== null &&
      !(Number.isFinite(minThroughput) && perf?.p50_throughput >= minThroughput)
    ) {
      return false;
    }
    return true;
  });
}

// sortModelRows orders rows locally. Latency/throughput read the merged
// `performance` field; unmeasured rows score to the end instead of posing as
// fast.
export function sortModelRows(rows, key) {
  if (!MODEL_SORT_FIELDS.includes(key)) {
    throw new Error(`Unknown --sort field "${key}". Expected: ${MODEL_SORT_FIELDS.join(" | ")}`);
  }
  // Unparseable or missing values must score to a definite extreme, or the
  // comparator reports them equal to everything and the sort is a no-op.
  const num = (x) => {
    if (x == null || x === "") return null;
    const n = Number(x);
    return Number.isFinite(n) ? n : null;
  };
  const asc = (x) => num(x) ?? Infinity;
  const desc = (x) => {
    const n = num(x);
    return n === null ? Infinity : -n;
  };
  const get = (m) => {
    switch (key) {
      case "id":
        return m.id || "";
      case "name":
        return m.name || "";
      case "context":
        return desc(m.context_length);
      case "prompt":
        return asc(m.pricing?.prompt);
      case "completion":
        return asc(m.pricing?.completion);
      case "latency":
        return asc(m.performance?.p50_latency);
      case "throughput":
        return desc(m.performance?.p50_throughput);
    }
  };
  return [...rows].sort((a, b) => {
    const va = get(a),
      vb = get(b);
    if (va < vb) return -1;
    if (va > vb) return 1;
    return 0;
  });
}

const HELP = `Usage: openrouter models [subcommand] [options]

Subcommands:
  list                       List all models (default)
  show <id>                  Full detail for a single model (pricing breakdown,
                             architecture, supported params, top provider).
                             Aliases: info, detail
  endpoints <author>/<slug>  List endpoints (provider variants) for a model
  parameters <author>/<slug> Supported request parameters for a model
                             (undocumented endpoint, may change)
  user                       Models filtered by your provider preferences,
                             privacy settings and guardrails (API key)
  count                      Get the total model count

Options for list:
  --category <name>          programming|roleplay|marketing|marketing/seo|
                             technology|science|translation|legal|finance|
                             health|trivia|academia
  --q <text>                 Server-side search by model name or slug
  --supported <param>        Filter by supported parameter (e.g. tools)
  --input-modalities <csv>   text,image,audio,file  (or "all")
  --output-modalities <csv>  text,image,embeddings,audio,video,rerank,
                             decisions,speech,transcription  (or "all")
  --context <tokens>         Minimum context length
  --min-price <$/M>          Minimum prompt price
  --max-price <$/M>          Maximum prompt price
  --arch <family>            Model architecture/family
  --model-authors <csv>      Model author slugs
  --providers <csv>          Hosting provider names
  --distillable <true|false> Filter by distillation capability
  --zdr                      Only models with ZDR endpoints
  --min-<name>-index <n>     Artificial Analysis index score bounds (0-100;
  --max-<name>-index <n>     unscored models are excluded). <name>:
                             intelligence|coding-agent|agentic|cyber|decision|
                             economics|engineering|finance-and-accounting|
                             healthcare-and-medical|legal|multilingual|
                             openness|strategy-and-ops (coding: retired by
                             Artificial Analysis, matches no model)
  --min-tool-success-rate <n>, --max-tool-success-rate <n>
  --min-age-days <n>, --max-age-days <n>
  --endpoints <csv>          Only models served on every listed API path, e.g.
                             /api/v1/messages or /api/alpha/extractions
                             (without --output-modalities: every modality)
  --region <region>          Only models with endpoints in a data region: eu | us
  --order <sort>             Server-side sort: most-popular|newest|top-weekly|
                             pricing-low-to-high|pricing-high-to-low|
                             context-high-to-low|throughput-high-to-low|
                             latency-low-to-high|intelligence-high-to-low|
                             coding-agent-high-to-low|agentic-high-to-low|
                             <index>-high-to-low (any --min-<name>-index name)|
                             design-arena-elo-high-to-low
  --filter <substr>          Local substring filter on id/name
  --free                     Only :free models
  --sort <field>             Local sort: id|name|context|prompt|completion|latency|throughput
  --max-latency <ms>         Drop models slower than N ms p50 (one extra keyless rankings call)
  --min-throughput <tok/s>   Drop models below N tokens/s p50 (one extra keyless rankings call)
`;

// Server-side filters shared by `list` and `user`.
function listQuery(values) {
  const query = {};
  if (values.q) query.q = values.q;
  if (values.category) query.category = values.category;
  if (values.supported) query.supported_parameters = values.supported;
  if (values["input-modalities"]) query.input_modalities = values["input-modalities"];
  if (values["output-modalities"]) query.output_modalities = values["output-modalities"];
  if (values.order) query.sort = values.order;
  const numeric = [
    ["context", "context"],
    ["min-price", "min_price"],
    ["max-price", "max_price"],
    ["min-output-price", "min_output_price"],
    ["max-output-price", "max_output_price"],
    ["min-age-days", "min_age_days"],
    ["max-age-days", "max_age_days"],
    ...INDEX_FLAGS,
    ["min-tool-success-rate", "min_tool_success_rate"],
    ["max-tool-success-rate", "max_tool_success_rate"],
  ];
  for (const [flag, key] of numeric) {
    if (values[flag] !== undefined) query[key] = numberOption(values[flag], `--${flag}`);
  }
  if (values.arch) query.arch = values.arch;
  if (values["model-authors"]) query.model_authors = values["model-authors"];
  if (values.providers) query.providers = values.providers;
  if (values.distillable !== undefined) query.distillable = values.distillable;
  if (values.zdr) query.zdr = "true";
  if (values.region) query.region = values.region;
  if (values.endpoints) query.endpoints = values.endpoints;
  return query;
}

const LIST_OPTIONS = {
  q: { type: "string" },
  category: { type: "string" },
  supported: { type: "string" },
  "input-modalities": { type: "string" },
  "output-modalities": { type: "string" },
  order: { type: "string" },
  context: { type: "string" },
  "min-price": { type: "string" },
  "max-price": { type: "string" },
  "min-output-price": { type: "string" },
  "max-output-price": { type: "string" },
  "max-latency": { type: "string" },
  "min-throughput": { type: "string" },
  arch: { type: "string" },
  "model-authors": { type: "string" },
  providers: { type: "string" },
  distillable: { type: "string" },
  zdr: { type: "boolean" },
  region: { type: "string" },
  endpoints: { type: "string" },
  "min-age-days": { type: "string" },
  "max-age-days": { type: "string" },
  ...Object.fromEntries(INDEX_FLAGS.map(([flag]) => [flag, { type: "string" }])),
  "min-tool-success-rate": { type: "string" },
  "max-tool-success-rate": { type: "string" },
};

function listFormatter(data, opts = {}) {
  const rows = data.data || [];
  const columns = [
    { label: "id", value: (m) => m.id },
    {
      label: "context",
      value: (m) => (m.context_length || "").toLocaleString?.() ?? m.context_length,
    },
    PRICE_COLUMN,
  ];
  if (opts.showPerformance) {
    columns.push(
      { label: "lat p50", value: (m) => fmtP50(m.performance?.p50_latency, "ms") },
      { label: "tput p50", value: (m) => fmtP50(m.performance?.p50_throughput, "t/s") },
    );
  }
  if (opts.showCreated) {
    columns.push({ label: "created", value: (m) => fmtCreated(m.created) });
  }
  columns.push({ label: "name", value: (m) => m.name || "" });
  table(rows.slice(0, 200), columns);
  if (rows.length > 200)
    outln(c.dim(`... ${rows.length - 200} more (use --json for the full list)`));
}

function fmtP50(x, unit) {
  const n = Number(x);
  if (x == null || !Number.isFinite(n) || n <= 0) return "-";
  return `${Math.round(n)}${unit}`;
}

function fmtCreated(created) {
  if (!created) return "-";
  return new Date(created * 1000).toISOString().slice(0, 10);
}

function fmtPerMillion(x) {
  if (x == null || x === "") return "-";
  const n = Number(x);
  if (!Number.isFinite(n)) return String(x);
  return "$" + (n * 1e6).toFixed(n * 1e6 < 0.1 ? 4 : 2) + "/M";
}

function fmtFlat(x) {
  if (x == null || x === "") return "-";
  const n = Number(x);
  if (!Number.isFinite(n)) return String(x);
  return "$" + n.toFixed(n < 0.001 ? 6 : 4);
}

function renderModelDetail(m) {
  outln(c.bold(m.name || m.id));
  outln(c.dim(m.id));
  if (m.canonical_slug && m.canonical_slug !== m.id) outln(c.dim(`canonical: ${m.canonical_slug}`));
  if (m.hugging_face_id) outln(c.dim(`hugging_face: ${m.hugging_face_id}`));
  outln("");
  if (m.description) {
    outln(m.description);
    outln("");
  }

  const a = m.architecture || {};
  outln(c.bold("architecture"));
  outln(`  modality:          ${a.modality ?? "-"}`);
  outln(`  input_modalities:  ${(a.input_modalities || []).join(", ") || "-"}`);
  outln(`  output_modalities: ${(a.output_modalities || []).join(", ") || "-"}`);
  outln(`  tokenizer:         ${a.tokenizer ?? "-"}`);
  outln(`  instruct_type:     ${a.instruct_type ?? "-"}`);
  outln("");

  const tp = m.top_provider || {};
  outln(c.bold("top provider"));
  outln(`  context_length:        ${tp.context_length ?? m.context_length ?? "-"}`);
  outln(`  max_completion_tokens: ${tp.max_completion_tokens ?? "-"}`);
  outln(`  is_moderated:          ${tp.is_moderated ?? "-"}`);
  outln("");

  const p = m.pricing || {};
  outln(c.bold("pricing  ") + c.dim("(per token unless noted)"));
  const priceRows = [
    ["prompt (input)", fmtPerMillion(p.prompt)],
    ["completion (output)", fmtPerMillion(p.completion)],
    ["input cache read", fmtPerMillion(p.input_cache_read)],
    ["input cache write", fmtPerMillion(p.input_cache_write)],
    ["internal reasoning", fmtPerMillion(p.internal_reasoning)],
    ["image input", p.image != null ? fmtFlat(p.image) + " /image" : "-"],
    ["request", p.request != null ? fmtFlat(p.request) + " /request" : "-"],
    ["web search", p.web_search != null ? fmtFlat(p.web_search) + " /search" : "-"],
  ];
  for (const [k, v] of priceRows) {
    if (v === "-") continue;
    outln(`  ${k.padEnd(22)} ${v}`);
  }
  outln("");

  outln(c.bold("supported_parameters"));
  outln("  " + ((m.supported_parameters || []).join(", ") || "-"));
  outln("");

  if (m.endpoints && m.endpoints.length) {
    outln(c.bold("served on"));
    outln("  " + m.endpoints.join(", "));
    outln("");
  }

  if (m.reasoning && Object.keys(m.reasoning).length) {
    outln(c.bold("reasoning"));
    for (const [k, v] of Object.entries(m.reasoning)) {
      outln(`  ${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`);
    }
    outln("");
  }

  if (m.supported_voices && m.supported_voices.length) {
    outln(c.bold("supported_voices"));
    outln("  " + m.supported_voices.join(", "));
    outln("");
  }

  if (m.default_parameters && Object.keys(m.default_parameters).length) {
    outln(c.bold("default_parameters"));
    for (const [k, v] of Object.entries(m.default_parameters)) {
      if (v == null) continue;
      outln(`  ${k}: ${v}`);
    }
    outln("");
  }

  if (m.knowledge_cutoff) outln(c.dim(`knowledge_cutoff: ${m.knowledge_cutoff}`));
  if (m.expiration_date) outln(c.dim(`expiration_date: ${m.expiration_date}`));
  if (m.created) outln(c.dim(`created: ${new Date(m.created * 1000).toISOString()}`));
  if (m.per_request_limits)
    outln(c.dim(`per_request_limits: ${JSON.stringify(m.per_request_limits)}`));
}

// GET /model/{author}/{slug}: one model by id, no key needed. Returns null
// when the id is unknown so the caller can fall back to a fuzzy match.
async function fetchModel(id, auth) {
  const slash = id.indexOf("/");
  const author = encodeURIComponent(id.slice(0, slash));
  const slug = encodeURIComponent(id.slice(slash + 1)).replace(/%3A/gi, ":");
  try {
    const res = await api("GET", `/model/${author}/${slug}`, { auth, requireAuth: false });
    return (res && res.data) || null;
  } catch (err) {
    if (err instanceof APIError && (err.status === 404 || err.status === 400)) return null;
    throw err;
  }
}

function nativeTools(e) {
  const keys = Object.keys(e.native_tools || {});
  return keys.map((k) => k.replace(/^openrouter:/, "")).join(",");
}

export async function modelsCommand(argv) {
  // A leading non-flag token is the subcommand; otherwise default to list
  // and keep argv intact so the list branch still sees its flags.
  const sub = argv[0] && !argv[0].startsWith("-") ? argv[0] : "list";
  const rest = sub === argv[0] ? argv.slice(1) : argv;

  if (sub === "show" || sub === "info" || sub === "detail") {
    const { values, positionals } = parseArgs(rest, {});
    if (values.help || positionals.length === 0) {
      process.stdout.write(
        "Usage: openrouter models show <model-id>\n\n" +
          "Show full details (pricing, architecture, capabilities) for one model.\n" +
          "An <author>/<slug> id (variants like :free too) is looked up directly, which\n" +
          "also finds image/video models the default list hides. Anything else is\n" +
          "matched against model ids and names. No API key needed.\n",
      );
      return values.help ? 0 : 1;
    }
    // An <author>/<slug> id resolves directly (aliases, :variants, and image
    // or video models the default list hides). A miss falls back to the
    // fuzzy match over the full list below.
    const direct = positionals[0].includes("/")
      ? await fetchModel(positionals[0], authFromValues(values))
      : null;
    if (direct) {
      if (isJsonMode()) printResult(direct);
      else renderModelDetail(direct);
      return 0;
    }
    const target = positionals[0].toLowerCase();
    // output_modalities=all so image/video/audio models are matchable too.
    const data = await api("GET", "/models", {
      auth: authFromValues(values),
      query: { output_modalities: "all" },
      requireAuth: false,
    });
    const rows = data.data || [];
    let m = rows.find((r) => (r.id || "").toLowerCase() === target);
    if (!m) m = rows.find((r) => (r.canonical_slug || "").toLowerCase() === target);
    if (!m) {
      const matches = rows.filter(
        (r) =>
          (r.id || "").toLowerCase().includes(target) ||
          (r.name || "").toLowerCase().includes(target),
      );
      if (matches.length === 1) m = matches[0];
      else if (matches.length > 1) {
        throw new Error(
          `Multiple matches for "${positionals[0]}":\n  ${matches
            .slice(0, 10)
            .map((r) => r.id)
            .join("\n  ")}${matches.length > 10 ? `\n  ...and ${matches.length - 10} more` : ""}`,
        );
      }
    }
    if (!m) throw new Error(`No model found matching "${positionals[0]}".`);

    if (isJsonMode()) {
      printResult(m);
      return 0;
    }
    renderModelDetail(m);
    return 0;
  }

  if (sub === "endpoints") {
    const { values, positionals } = parseArgs(rest, {
      sort: { type: "string" },
      best: { type: "boolean" },
    });
    if (values.help || positionals.length === 0) {
      process.stdout.write(
        "Usage: openrouter models endpoints <author>/<slug> [options]\n\n" +
          "List provider endpoints (variants) for a model, with throughput,\n" +
          "latency, uptime, and pricing.\n\n" +
          "Options:\n" +
          "  --sort <field>   throughput | latency | prompt | completion | uptime | context\n" +
          "                   Sort the list before display (best first).\n" +
          "  --best           Show only the top row after sorting.\n",
      );
      return values.help ? 0 : 1;
    }
    if (values.sort && !ENDPOINT_SORT_FIELDS.includes(values.sort)) {
      throw new Error(
        `Unknown --sort field "${values.sort}". Expected: ${ENDPOINT_SORT_FIELDS.join(" | ")}`,
      );
    }
    const target = positionals[0];
    const slash = target.indexOf("/");
    if (slash === -1) throw new Error("Expected <author>/<slug>");
    const author = target.slice(0, slash);
    const slug = target.slice(slash + 1);
    const data = await api("GET", `/models/${author}/${slug}/endpoints`, {
      auth: authFromValues(values),
      requireAuth: false,
    });
    let eps = (data.data && data.data.endpoints) || data.endpoints || [];
    if (values.sort) {
      const key = values.sort;
      const score = (e) => {
        const p = e.pricing || {};
        const t = e.throughput_last_30m || {};
        const l = e.latency_last_30m || {};
        switch (key) {
          case "throughput":
            return -(t.p50 ?? -Infinity);
          case "latency":
            return l.p50 ?? Infinity;
          case "prompt":
            return Number(p.prompt ?? Infinity);
          case "completion":
            return Number(p.completion ?? Infinity);
          case "uptime":
            return -(e.uptime_last_30m ?? -Infinity);
          case "context":
            return -(e.context_length ?? -Infinity);
        }
      };
      eps = [...eps].sort((a, b) => {
        const va = score(a),
          vb = score(b);
        if (Number.isNaN(va)) return 1;
        if (Number.isNaN(vb)) return -1;
        return va - vb;
      });
    }
    if (values.best) eps = eps.slice(0, 1);

    printResult({ ...data, data: { ...(data.data || {}), endpoints: eps } }, () => {
      table(eps, [
        { label: "provider", value: (e) => e.provider_name || e.name || "" },
        { label: "status", value: (e) => e.status ?? "" },
        { label: "context", value: (e) => e.context_length ?? "" },
        { label: "max_out", value: (e) => e.max_completion_tokens ?? "" },
        PRICE_COLUMN,
        {
          label: "tput p50",
          value: (e) =>
            e.throughput_last_30m?.p50 != null
              ? Number(e.throughput_last_30m.p50).toFixed(0) + " tok/s"
              : "",
        },
        {
          label: "lat p50",
          value: (e) =>
            e.latency_last_30m?.p50 != null
              ? Number(e.latency_last_30m.p50).toFixed(0) + " ms"
              : "",
        },
        {
          label: "uptime 30m",
          value: (e) =>
            e.uptime_last_30m != null ? Number(e.uptime_last_30m).toFixed(1) + "%" : "",
        },
        { label: "quant", value: (e) => e.quantization || "" },
        { label: "native tools", value: nativeTools },
      ]);
    });
    return 0;
  }

  if (sub === "user") {
    let parsed;
    try {
      parsed = parseArgs(rest, {
        ...PAGINATION_OPTIONS,
        "output-modalities": { type: "string" },
        order: { type: "string" },
        sort: { type: "string" },
        client: { type: "string" },
      });
    } catch (err) {
      // `models user` used to forward every list filter; the endpoint only
      // takes these, so say so instead of a bare "Unknown option".
      if (err.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") {
        throw new Error(
          `${err.message.split(".")[0]}. models user only supports --output-modalities, --order/--sort, --client, --limit and --offset; use \`openrouter models list\` for search filters.`,
        );
      }
      throw err;
    }
    const { values } = parsed;
    if (values.help) {
      process.stdout.write(
        "Usage: openrouter models user [options]\n\n" +
          "List models filtered by your provider preferences, privacy settings, and\n" +
          "guardrails. Uses your API key; on a regional host (eu/us) only models that\n" +
          "can route in-region are returned.\n\n" +
          "Options:\n" +
          "  --output-modalities <csv>  text,image,embeddings,audio,video,rerank,decisions,\n" +
          '                             speech,transcription (or "all"). Default: text\n' +
          "  --client <harness>         Only models the named coding harness offers:\n" +
          "                             claude_code | claude_desktop | codex. When a\n" +
          "                             guardrail sets enforce_first_party_harness_models,\n" +
          "                             only the harness vendor's own models.\n" +
          "  --order <sort>             Server-side sort: most-popular|newest|top-weekly|\n" +
          "                             pricing-low-to-high|pricing-high-to-low|\n" +
          "                             context-high-to-low|throughput-high-to-low|\n" +
          "                             latency-low-to-high|intelligence-high-to-low|\n" +
          "                             coding-agent-high-to-low|agentic-high-to-low|\n" +
          "                             design-arena-elo-high-to-low\n" +
          "  --sort <sort>              Alias for --order\n" +
          "  --limit <n>                Max rows (1-1000). Omit limit and offset for all\n" +
          "  --offset <n>               Rows to skip\n",
      );
      return 0;
    }
    const query = paginationQuery(values);
    if (values["output-modalities"]) query.output_modalities = values["output-modalities"];
    if (values.order || values.sort) query.sort = values.order || values.sort;
    if (values.client) {
      if (!["claude_code", "claude_desktop", "codex"].includes(values.client)) {
        throw new Error(
          `Unknown --client "${values.client}". Expected: claude_code, claude_desktop, codex`,
        );
      }
      query.client = values.client;
    }
    const data = await api("GET", "/models/user", {
      auth: authFromValues(values),
      query,
    });
    printResult(data, () => listFormatter(data));
    return 0;
  }

  if (sub === "parameters" || sub === "params") {
    const { values, positionals } = parseArgs(rest, {
      provider: { type: "string" },
    });
    if (values.help || positionals.length === 0) {
      process.stdout.write(
        "Usage: openrouter models parameters <author>/<slug> [--provider <slug>]\n\n" +
          "Show the request parameters a model supports. Optionally scope to one provider.\n" +
          "Note: /parameters is not in the public API spec; it works today but may change.\n" +
          "For the documented list see `openrouter models show <id>` (supported_parameters).\n",
      );
      return values.help ? 0 : 1;
    }
    const target = positionals[0];
    const slash = target.indexOf("/");
    if (slash === -1) throw new Error("Expected <author>/<slug>");
    const author = target.slice(0, slash);
    const slug = target.slice(slash + 1);
    const query = {};
    if (values.provider) query.provider = values.provider;
    const data = await api("GET", `/parameters/${author}/${slug}`, {
      auth: authFromValues(values),
      query,
    });
    printResult(data, () => {
      const d = data.data || data;
      outln(d.model || target);
      for (const p of d.supported_parameters || []) outln(`  ${p}`);
    });
    return 0;
  }

  if (sub === "count") {
    const { values } = parseArgs(rest, {
      "output-modalities": { type: "string" },
    });
    const query = {};
    if (values["output-modalities"]) query.output_modalities = values["output-modalities"];
    const data = await api("GET", "/models/count", {
      auth: authFromValues(values),
      query,
      requireAuth: false,
    });
    printResult(data, () => outln(JSON.stringify(data)));
    return 0;
  }

  const { values } = parseArgs(rest, {
    ...LIST_OPTIONS,
    filter: { type: "string" },
    free: { type: "boolean" },
    sort: { type: "string" },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const query = listQuery(values);

  const data = await api("GET", "/models", {
    auth: authFromValues(values),
    query,
    requireAuth: false,
  });

  let rows = data.data || [];
  if (values.filter) {
    const f = values.filter.toLowerCase();
    rows = rows.filter(
      (m) => (m.id || "").toLowerCase().includes(f) || (m.name || "").toLowerCase().includes(f),
    );
  }
  if (values.free) rows = rows.filter((m) => (m.id || "").endsWith(":free"));

  const wantsPerformance =
    values.sort === "latency" ||
    values.sort === "throughput" ||
    values["max-latency"] != null ||
    values["min-throughput"] != null ||
    values.order === "latency-low-to-high" ||
    values.order === "throughput-high-to-low";
  if (wantsPerformance) {
    const auth = authFromValues(values);
    rows = attachPerformance(rows, await fetchPerformance(auth));
    rows = filterByPerformance(rows, values);
  }

  if (values.sort) rows = sortModelRows(rows, values.sort);

  const filtered = { ...data, data: rows };
  if (values.filter || values.free) filtered.total_count = rows.length;
  printResult(filtered, () =>
    listFormatter(filtered, {
      showPerformance: wantsPerformance,
      showCreated: values.order === "newest",
    }),
  );
  return 0;
}

export async function providersCommand(argv) {
  const { values } = parseArgs(argv, {});
  if (values.help) {
    process.stdout.write("Usage: openrouter providers\n\nList all providers.\n");
    return 0;
  }
  const data = await api("GET", "/providers", {
    auth: authFromValues(values),
    requireAuth: false,
  });
  printResult(data, () => {
    const rows = data.data || [];
    table(rows, [
      { label: "slug", value: (p) => p.slug || p.id || "" },
      { label: "name", value: (p) => p.name || "" },
      { label: "hq", value: (p) => p.headquarters || "" },
      { label: "datacenters", value: (p) => (p.datacenters || []).join(",") || "" },
      { label: "privacy", value: (p) => (p.privacy_policy_url ? "yes" : "") },
      { label: "tos", value: (p) => (p.terms_of_service_url ? "yes" : "") },
      { label: "status", value: (p) => (p.status_page_url ? "yes" : "") },
    ]);
  });
  return 0;
}
