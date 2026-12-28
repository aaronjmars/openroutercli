import { randomUUID } from "node:crypto";
import { parseArgs, authFromValues } from "../args.js";
import { api } from "../api.js";
import { info, outln, printResult } from "../output.js";

const TYPES = ["bug", "friction", "feature", "docs", "praise", "other"];
const IMPACTS = ["blocked", "worked_around", "friction", "none"];

const HELP = `Usage: openrouter feedback --type <t> --impact <i> --summary <text> --details <text> [options]

Send product feedback about OpenRouter to the OpenRouter team. No key is needed;
a stored or --key user key links the report to your account. Never put secrets or
personal data in it. Limit: 4 per minute, 20 per day.
To report a problem with one generation, use "openrouter generation feedback".

      --type <t>            ${TYPES.join(" | ")}
      --impact <i>          ${IMPACTS.join(" | ")}
      --summary <text>      One line (max 300 chars)
      --details <text>      What happened (max 2180 chars)
      --task <text>         What you were trying to do (max 300 chars)
      --expected <text>     What you expected (max 500 chars)
      --actual <text>       What happened instead (max 500 chars)
      --tool <name>         Tool name or API path, e.g. /chat/completions (max 120 chars)
      --topic <slug>        Lowercase slug (max 32 chars)
      --other-type <text>   Your own category, 1 to 3 words (max 40 chars)
      --anonymous           Send no API key
      --submission-id <id>  UUID of an earlier try, so a retry is not counted twice
`;

// Flag -> [body field, max length after trimming], from the API schema.
const TEXT_FIELDS = {
  summary: ["summary", 300],
  details: ["details", 2180],
  task: ["task", 300],
  expected: ["expected", 500],
  actual: ["actual", 500],
  tool: ["tool", 120],
  topic: ["topic", 32],
  "other-type": ["other_type", 40],
};

function choice(value, flag, allowed) {
  if (!value) throw new Error(`${flag} is required (${allowed.join(", ")})`);
  if (!allowed.includes(value)) {
    throw new Error(`Invalid ${flag}: ${value} (use ${allowed.join(", ")})`);
  }
  return value;
}

export async function feedbackCommand(argv) {
  const { values, positionals } = parseArgs(argv, {
    type: { type: "string" },
    impact: { type: "string" },
    anonymous: { type: "boolean" },
    "submission-id": { type: "string" },
    ...Object.fromEntries(Object.keys(TEXT_FIELDS).map((flag) => [flag, { type: "string" }])),
  });
  if (values.help || !argv.length) {
    process.stdout.write(HELP);
    return values.help ? 0 : 1;
  }
  if (positionals.length) throw new Error(`Unexpected argument: "${positionals[0]}"`);
  if (values.anonymous && values.key) throw new Error("--anonymous and --key cannot be combined");
  const body = {
    type: choice(values.type, "--type", TYPES),
    impact: choice(values.impact, "--impact", IMPACTS),
  };
  for (const [flag, [field, max]] of Object.entries(TEXT_FIELDS)) {
    const text = values[flag]?.trim();
    if (!text) {
      if (flag === "summary" || flag === "details" || values[flag] !== undefined) {
        throw new Error(`--${flag} needs text`);
      }
      continue;
    }
    if (text.length > max) throw new Error(`--${flag} is longer than ${max} characters`);
    body[field] = text;
  }
  body.submission_id = values["submission-id"] || randomUUID();
  let data;
  try {
    data = await api("POST", "/feedback", {
      auth: authFromValues(values),
      requireAuth: false,
      anonymous: values.anonymous,
      body,
    });
  } catch (err) {
    info(`to retry the same report, add --submission-id ${body.submission_id}`);
    throw err;
  }
  printResult(data, () => outln(`feedback sent (${data?.data?.feedback_item_id ?? "no id"})`));
  return 0;
}
