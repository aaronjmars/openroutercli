import {
  parseArgs,
  authFromValues,
  numberOption,
  loadJson,
  applyRequestFields,
  MEDIA_FIELD_OPTIONS,
  MEDIA_FIELD_HELP,
} from "../args.js";
import { api } from "../api.js";
import { mediaUrl, jobCommand, JOB_OPTIONS } from "../media.js";
import {
  c,
  info,
  isJsonMode,
  outln,
  pricePerMillion,
  printResult,
  table,
  writeBinaryOutput,
} from "../output.js";

const HELP = `Usage: openrouter image <subcommand> [options]

Subcommands:
  create [prompt...]              Generate image(s) (default)
  job <jobId> [--wait]            Status of an --async job, its signed URLs once
                                  completed (--wait polls until it ends)
  models                          List image-generation models
  endpoints <author>/<slug>       List provider variants for a model

job options:
      --wait             Poll until completed or failed (exit 4 on failed)
      --interval <s>     Seconds between polls (default: 5)
      --timeout <s>      Give up after this many seconds (default: 600)

create options:
  -m, --model <id>       Image model id (required)
  -p, --prompt <text>    Prompt (or pass as positional)
      --n <count>        Number of images to generate (1-10, upper bound)
      --resolution <r>   Tier: 512 | 768 | 1K | 1.5K | 2K | 4K
      --size <s>         Tier ("2K") or exact pixels ("2048x2048"); exact pixels
                         win, a clashing --resolution/--aspect is a 400
      --aspect <ratio>   auto | 1:1 | 2:3 | 3:2 | 3:4 | 4:3 | 4:5 | 5:4 | 5:7 | 7:5 |
                         9:16 | 16:9 | 9:21 | 21:9 | 1:2 | 2:1 | 1:4 | 4:1 | 1:8 |
                         8:1 | 5:2 | 2.35:1 | 9:19.5 | 19.5:9 | 9:20 | 20:9
      --image <url|path> Reference image for image-to-image (repeatable, max 16);
                         local files are sent as data URLs
      --quality <q>      auto | low | medium | high | xhigh | max
      --format <fmt>     png | jpeg | webp | svg | gif (gif = animation on models
                         that support it, e.g. openai/gpt-image-2.6-*)
      --frames <n>       Animation frames, 2-64 (gif only)
      --frame-ms <ms>    Display time per frame, 20-2000 ms (gif only)
      --markup <url|path> Transparent PNG overlay (arrows, circles) the size of
                         the first --image, guiding where an edit applies
      --edit-details <json|@file> image_edit_details from a previous answer
                         (data[].image_edit_details), sent back with that image
                         as the first --image to keep editing it (OpenAI
                         gpt-image, Gemini; other providers ignore it)
      --compression <n>  0-100, webp/jpeg only
      --background <b>   auto | transparent | opaque
      --response-format <f> b64_json (default, saved to files) | url (signed
                         OpenRouter-hosted URL, valid up to 24h, printed)
      --seed <n>
      --async            Submit a job (POST /images/jobs) and print its id;
                         read it with "image job <id> --wait". Outputs are
                         signed URLs; refused with stream or zero data retention
      --provider <json|@file>
      --extra <json|@file> Extra fields merged into the body (last)
${MEDIA_FIELD_HELP}  -o, --out <file>       Output file (prefix when generating multiple)
`;

function printImageJob(data) {
  printResult(data, () => {
    outln(`${c.bold("job:")} ${data.id}`);
    outln(`${c.bold("status:")} ${data.status}`);
    if (data.generation_id) outln(`${c.bold("generation:")} ${data.generation_id}`);
    if (data.polling_url) outln(`${c.bold("poll:")} ${data.polling_url}`);
    if (data.error) outln(`${c.bold("error:")} ${data.error}`);
    for (const [i, url] of (data.urls || []).entries()) outln(`${c.bold(`url[${i}]:`)} ${url}`);
    if (data.expires_at != null) {
      const when = new Date(Number(data.expires_at) * 1000);
      const shown = Number.isNaN(when.getTime()) ? data.expires_at : when.toISOString();
      outln(`${c.bold("expires:")} ${shown}`);
    }
    if (data.usage) outln(`${c.bold("usage:")} ${JSON.stringify(data.usage)}`);
  });
}

const KNOWN_SUBCOMMANDS = new Set(["create", "generate", "job", "models", "endpoints"]);

export async function imageCommand(argv) {
  const sub = argv[0] && KNOWN_SUBCOMMANDS.has(argv[0]) ? argv[0] : null;
  const rest = sub ? argv.slice(1) : argv;

  if (argv[0] === "-h" || argv[0] === "--help" || argv[0] === "help") {
    process.stdout.write(HELP);
    return 0;
  }
  if (rest.includes("-h") || rest.includes("--help")) {
    process.stdout.write(HELP);
    return 0;
  }

  if (sub === "models") {
    const { values } = parseArgs(rest, {});
    const data = await api("GET", "/images/models", {
      auth: authFromValues(values),
      requireAuth: false,
    });
    printResult(data, () => {
      const rows = data.data || [];
      table(rows, [
        { label: "id", value: (m) => m.id },
        { label: "context", value: (m) => m.context_length ?? "" },
        { label: "$/M", value: (m) => pricePerMillion((m.pricing || {}).prompt) },
        { label: "name", value: (m) => m.name || "" },
      ]);
    });
    return 0;
  }

  if (sub === "job") {
    const { values, positionals } = parseArgs(rest, JOB_OPTIONS);
    if (!positionals[0]) throw new Error("jobId required");
    return jobCommand(`/images/jobs/${encodeURIComponent(positionals[0])}`, values, printImageJob);
  }

  if (sub === "endpoints") {
    const { values, positionals } = parseArgs(rest, {});
    if (!positionals[0]) throw new Error("Expected <author>/<slug>");
    const target = positionals[0];
    const slash = target.indexOf("/");
    if (slash === -1) throw new Error("Expected <author>/<slug>");
    const author = target.slice(0, slash);
    const slug = target.slice(slash + 1);
    const data = await api("GET", `/images/models/${author}/${slug}/endpoints`, {
      auth: authFromValues(values),
      requireAuth: false,
    });
    const eps = (data.data && data.data.endpoints) || data.endpoints || [];
    printResult(data, () => {
      table(eps, [
        { label: "provider", value: (e) => e.provider_name || e.name || "" },
        {
          label: "in/out $/M",
          value: (e) => {
            const p = e.pricing || {};
            return `${pricePerMillion(p.prompt)}/${pricePerMillion(p.completion)}`;
          },
        },
        { label: "quant", value: (e) => e.quantization || "" },
      ]);
    });
    return 0;
  }

  // default (no subcommand) or create/generate: POST /images
  const { values, positionals } = parseArgs(rest, {
    model: { type: "string", short: "m" },
    prompt: { type: "string", short: "p" },
    n: { type: "string" },
    resolution: { type: "string" },
    size: { type: "string" },
    aspect: { type: "string" },
    image: { type: "string", multiple: true },
    quality: { type: "string" },
    format: { type: "string" },
    frames: { type: "string" },
    "frame-ms": { type: "string" },
    markup: { type: "string" },
    "edit-details": { type: "string" },
    compression: { type: "string" },
    background: { type: "string" },
    "response-format": { type: "string" },
    seed: { type: "string" },
    async: { type: "boolean" },
    provider: { type: "string" },
    extra: { type: "string" },
    out: { type: "string", short: "o" },
    ...MEDIA_FIELD_OPTIONS,
  });
  if (!values.model) throw new Error("--model is required");
  const prompt = values.prompt || positionals.join(" ").trim();
  if (!prompt) throw new Error("Prompt is required");

  const body = { model: values.model, prompt };
  if (values.n) body.n = numberOption(values.n, "--n");
  if (values.resolution) body.resolution = values.resolution;
  if (values.size) body.size = values.size;
  if (values.aspect) body.aspect_ratio = values.aspect;
  if (values.image?.length) {
    if (values.image.length > 16) throw new Error("--image accepts at most 16 references");
    body.input_references = [];
    for (const img of values.image) {
      body.input_references.push({ type: "image_url", image_url: { url: await mediaUrl(img) } });
    }
  }
  if (values.quality) body.quality = values.quality;
  if (values.format) body.output_format = values.format;
  if (values.frames) body.frame_count = numberOption(values.frames, "--frames");
  if (values["frame-ms"]) body.frame_duration_ms = numberOption(values["frame-ms"], "--frame-ms");
  if (values.markup) {
    if (!body.input_references) throw new Error("--markup needs at least one --image to edit");
    body.markup = { type: "image_url", image_url: { url: await mediaUrl(values.markup) } };
  }
  if (values["edit-details"]) {
    if (!body.input_references)
      throw new Error("--edit-details needs the image it belongs to as --image");
    const details = await loadJson(values["edit-details"], "--edit-details");
    body.image_edit_details = Array.isArray(details) ? details : [details];
  }
  if (values.compression)
    body.output_compression = numberOption(values.compression, "--compression");
  if (values.background) body.background = values.background;
  if (values["response-format"]) {
    if (!["b64_json", "url"].includes(values["response-format"])) {
      throw new Error("--response-format must be b64_json or url");
    }
    body.response_format = values["response-format"];
  }
  if (values.seed) body.seed = numberOption(values.seed, "--seed");
  if (values.provider) body.provider = await loadJson(values.provider, "--provider");
  await applyRequestFields(body, values);
  if (values.extra) Object.assign(body, await loadJson(values.extra, "--extra"));

  if (values.async) {
    if (values["response-format"] === "b64_json") {
      throw new Error("--async always delivers signed URLs; drop --response-format b64_json");
    }
    delete body.response_format;
    const job = await api("POST", "/images/jobs", { auth: authFromValues(values), body });
    printImageJob(job);
    if (!isJsonMode()) info(`next: openrouter image job ${job.id} --wait`);
    return 0;
  }

  const data = await api("POST", "/images", { auth: authFromValues(values), body });

  if (isJsonMode()) {
    printResult(data);
    return 0;
  }

  const images = data.data || [];
  const ext = values.format || "png";
  const single = images.length === 1;
  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    if (img.b64_json) {
      const bytes = Buffer.from(img.b64_json, "base64");
      let out;
      if (values.out) out = single ? values.out : `${values.out}-${i}.${ext}`;
      else out = `image-${i}.${ext}`;
      await writeBinaryOutput(bytes, out);
    } else if (img.url) {
      outln(img.url);
    }
  }
  if (data.expires_at != null && images.some((img) => !img.b64_json && img.url)) {
    const when = new Date(Number(data.expires_at) * 1000);
    const shown = Number.isNaN(when.getTime()) ? data.expires_at : when.toISOString();
    info(`urls expire: ${shown}`);
  }
  return 0;
}
