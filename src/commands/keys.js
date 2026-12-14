import { parseArgs, authFromValues, numberOption, loadJson } from "../args.js";
import { api } from "../api.js";
import { c, outln, printResult, table } from "../output.js";

const HELP = `Usage: openrouter keys <subcommand> [options]

Manage API keys (requires a provisioning/management key).

Subcommands:
  list [options]                  List API keys
  get <hash>                      Get a single key
  create <name> [options]         Create a key
  update <hash> [options]         Update a key
  delete <hash>                   Delete a key
  tags list                       Organization tag keys, locks and approved values
  tags get <key>                  One tag key
  tags create <key> [options]     Define a tag key (409 if it exists)
  tags update <key> [options]     Change its lock or approved values
  tags delete <key>               Delete it: also strips it from every API key
                                  and from required tag keys

tags create / update options (organization management key):
  --value <v>            Approved value; repeatable or comma-separated, at most
                         100 (replaces the stored list as a whole)
  --clear-values         update: remove every approved value
  --lock / --unlock      Members may use only an approved value (org-wide)

list options:
  --offset <n>           Pagination offset
  --include-disabled     Include disabled keys
  --include-expired      Include expired keys (hidden by default)
  --workspace <uuid>     Keys in this workspace (default: the default workspace)
  --creator <user_id>    Only keys created by this user
  --tag <key[:value]>    Only keys with this tag (team = any value,
                         team:billing = that value; case-insensitive)

create options:
  --limit <usd>          Spending limit
  --limit-reset <p>      daily | weekly | monthly
  --expires-at <iso>     ISO 8601 UTC expiry with seconds (2027-12-31T23:59:59Z)
  --workspace <uuid>     Workspace id
  --include-byok         Include BYOK in limit
  --disabled             Create the key already disabled (not in the API spec;
                         check with keys get)
  --creator <user_id>    Org member who owns the key (organization keys)
  --external-user <id>   Partner end-user id to attribute the key to
  --external-api-key <k> Partner-supplied key (32+ chars) tied to that user;
                         needs --external-user
  --tag <key[:value]>    Tag the key; repeatable or comma-separated, at most 5
                         (team:billing, beta)
  --extra <json|@file>   Extra body fields, merged last

update options:
  --name <name>
  --limit <usd>
  --limit-reset <p>
  --workspace <uuid>     Move the key to this workspace
  --include-byok / --no-include-byok
  --disabled / --enabled
  --tag <key[:value]>    Replace the key's tags with this set (repeatable,
                         at most 5)
  --clear-tags           Remove all tags
  --extra <json|@file>   Extra body fields, merged last

  The expiry is set at create time only; the API cannot change it later.
`;

// --extra merges arbitrary fields last, for API fields without a flag.
async function mergeExtra(body, values) {
  const extra = await loadJson(values.extra, "--extra");
  if (extra === undefined) return body;
  if (!extra || typeof extra !== "object" || Array.isArray(extra)) {
    throw new Error("--extra must be a JSON object");
  }
  return { ...body, ...extra };
}

// --tag team:billing --tag beta (or "team:billing,beta") -> [{key, value}, {key}].
// The value may itself hold ':', so only the first one splits.
export function parseTags(values) {
  const tags = (values || []).flatMap((v) =>
    v
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean)
      .map((t) => {
        const i = t.indexOf(":");
        if (i === 0) throw new Error(`--tag needs a key: ${t}`);
        return i < 0 ? { key: t } : { key: t.slice(0, i), value: t.slice(i + 1) };
      }),
  );
  if (tags.length > 5) throw new Error("--tag: at most 5 tags per key");
  return tags;
}

function tagList(k) {
  return (k.tags || []).map((t) => (t.value ? `${t.key}:${t.value}` : t.key)).join(", ");
}

const TAG_OPTIONS = {
  value: { type: "string", multiple: true },
  "clear-values": { type: "boolean" },
  lock: { type: "boolean" },
  unlock: { type: "boolean" },
};

function tagBody(values) {
  const body = {};
  if (values.value && values["clear-values"])
    throw new Error("use --value or --clear-values, not both");
  if (values.lock && values.unlock) throw new Error("use --lock or --unlock, not both");
  if (values.value) {
    body.allowed_values = values.value.flatMap((v) =>
      v
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean),
    );
    if (body.allowed_values.length > 100) throw new Error("--value: at most 100 values");
  }
  if (values["clear-values"]) body.allowed_values = [];
  if (values.lock) body.is_values_locked = true;
  if (values.unlock) body.is_values_locked = false;
  return body;
}

function printTag(data) {
  printResult(data, () => {
    const t = data.data || data;
    outln(`${c.bold("key:")} ${t.key}`);
    outln(`${c.bold("locked:")} ${t.is_values_locked ? "yes" : "no"}`);
    outln(`${c.bold("values:")} ${(t.allowed_values || []).join(", ") || "(any)"}`);
  });
}

// /api-key-tags: organization-wide tag key definitions (management key).
async function tagsCommand(argv) {
  const sub = argv[0];
  const rest = argv.slice(1);
  const opts = (values) => ({ auth: authFromValues(values), requiresManagement: true });
  const keyPath = (k) => `/api-key-tags/${encodeURIComponent(k)}`;

  if (sub === "list") {
    const { values } = parseArgs(rest, {});
    const data = await api("GET", "/api-key-tags", opts(values));
    printResult(data, () => {
      table(data.data || [], [
        { label: "key", value: (t) => t.key },
        { label: "locked", value: (t) => (t.is_values_locked ? "yes" : "") },
        { label: "values", value: (t) => (t.allowed_values || []).join(", ") },
      ]);
    });
    return 0;
  }
  if (sub === "get") {
    const { values, positionals } = parseArgs(rest, {});
    if (!positionals[0]) throw new Error("tag key required");
    printTag(await api("GET", keyPath(positionals[0]), opts(values)));
    return 0;
  }
  if (sub === "create") {
    const { values, positionals } = parseArgs(rest, TAG_OPTIONS);
    if (!positionals[0]) throw new Error("tag key required");
    if (values["clear-values"]) throw new Error("--clear-values is for update");
    const body = { key: positionals[0], ...tagBody(values) };
    printTag(await api("POST", "/api-key-tags", { ...opts(values), body }));
    return 0;
  }
  if (sub === "update") {
    const { values, positionals } = parseArgs(rest, TAG_OPTIONS);
    if (!positionals[0]) throw new Error("tag key required");
    const body = tagBody(values);
    if (!Object.keys(body).length) {
      throw new Error("nothing to update: pass --value, --clear-values, --lock or --unlock");
    }
    printTag(await api("PATCH", keyPath(positionals[0]), { ...opts(values), body }));
    return 0;
  }
  if (sub === "delete") {
    const { values, positionals } = parseArgs(rest, {});
    if (!positionals[0]) throw new Error("tag key required");
    const data = await api("DELETE", keyPath(positionals[0]), opts(values));
    printResult(data, () =>
      outln(`deleted (removed from ${data.removed_from_key_count ?? 0} keys)`),
    );
    return 0;
  }
  throw new Error(
    `Unknown keys tags subcommand: ${sub || "(none)"} (list | get | create | update | delete)`,
  );
}

export async function keysCommand(argv) {
  const sub = argv[0];
  const rest = argv.slice(1);
  if (!sub || sub === "-h" || sub === "--help" || sub === "help") {
    process.stdout.write(HELP);
    return sub ? 0 : 1;
  }

  if (rest.includes("-h") || rest.includes("--help")) {
    process.stdout.write(HELP);
    return 0;
  }

  if (sub === "tags") return tagsCommand(rest);

  if (sub === "list") {
    const { values } = parseArgs(rest, {
      offset: { type: "string" },
      "include-disabled": { type: "boolean" },
      "include-expired": { type: "boolean" },
      workspace: { type: "string" },
      creator: { type: "string" },
      tag: { type: "string" },
    });
    const query = {};
    if (values.offset) query.offset = values.offset;
    if (values["include-disabled"]) query.include_disabled = "true";
    if (values["include-expired"]) query.include_expired = "true";
    if (values.workspace) query.workspace_id = values.workspace;
    if (values.creator) query.creator_user_id = values.creator;
    if (values.tag) query.tag = values.tag;
    const data = await api("GET", "/keys", {
      auth: authFromValues(values),
      requiresManagement: true,
      query,
    });
    printResult(data, () => {
      const rows = data.data || [];
      table(rows, [
        { label: "name", value: (k) => k.name || "" },
        { label: "hash", value: (k) => k.hash || k.id || "" },
        { label: "usage", value: (k) => k.usage ?? "" },
        { label: "limit", value: (k) => k.limit ?? "" },
        { label: "disabled", value: (k) => (k.disabled ? "yes" : "") },
        { label: "tags", value: tagList },
        { label: "expires", value: (k) => k.expires_at || "" },
        { label: "last used", value: (k) => k.last_used_at || "" },
      ]);
    });
    return 0;
  }

  if (sub === "get") {
    const { values, positionals } = parseArgs(rest, {});
    if (!positionals[0]) throw new Error("hash required");
    const data = await api("GET", `/keys/${encodeURIComponent(positionals[0])}`, {
      auth: authFromValues(values),
      requiresManagement: true,
    });
    printResult(data);
    return 0;
  }

  if (sub === "create") {
    const { values, positionals } = parseArgs(rest, {
      limit: { type: "string" },
      "limit-reset": { type: "string" },
      "expires-at": { type: "string" },
      workspace: { type: "string" },
      "include-byok": { type: "boolean" },
      disabled: { type: "boolean" },
      creator: { type: "string" },
      "external-user": { type: "string" },
      "external-api-key": { type: "string" },
      tag: { type: "string", multiple: true },
      extra: { type: "string" },
    });
    const name = positionals[0];
    if (!name) throw new Error("name required");
    if (values["external-api-key"] && !values["external-user"]) {
      throw new Error("--external-api-key needs --external-user");
    }
    const body = { name };
    if (values.limit) body.limit = numberOption(values.limit, "--limit");
    if (values["limit-reset"]) body.limit_reset = values["limit-reset"];
    if (values["expires-at"]) body.expires_at = values["expires-at"];
    if (values.workspace) body.workspace_id = values.workspace;
    if (values["include-byok"]) body.include_byok_in_limit = true;
    if (values.disabled) body.disabled = true;
    if (values.creator) body.creator_user_id = values.creator;
    if (values["external-user"]) {
      body.external = { user: values["external-user"] };
      if (values["external-api-key"]) body.external.api_key = values["external-api-key"];
    }
    if (values.tag) body.tags = parseTags(values.tag);
    const data = await api("POST", "/keys", {
      auth: authFromValues(values),
      requiresManagement: true,
      body: await mergeExtra(body, values),
    });
    printResult(data, () => {
      const k = data.key || (data.data && data.data.key);
      const meta = data.data || data;
      outln(c.bold("key (save this - shown only once):"));
      outln("  " + (k || "(see JSON)"));
      outln(c.dim(JSON.stringify(meta, null, 2)));
    });
    return 0;
  }

  if (sub === "update") {
    const { values, positionals } = parseArgs(rest, {
      name: { type: "string" },
      limit: { type: "string" },
      "limit-reset": { type: "string" },
      "expires-at": { type: "string" },
      workspace: { type: "string" },
      "include-byok": { type: "boolean" },
      "no-include-byok": { type: "boolean" },
      disabled: { type: "boolean" },
      enabled: { type: "boolean" },
      tag: { type: "string", multiple: true },
      "clear-tags": { type: "boolean" },
      extra: { type: "string" },
    });
    if (!positionals[0]) throw new Error("hash required");
    // PATCH /keys/{hash} has no expires_at: the API drops it (or answers
    // "No update fields provided" when it is the only field).
    if (values["expires-at"]) {
      throw new Error(
        "--expires-at can only be set when creating a key; the API cannot change it later.",
      );
    }
    const body = {};
    if (values.name) body.name = values.name;
    if (values.limit) body.limit = numberOption(values.limit, "--limit");
    if (values["limit-reset"]) body.limit_reset = values["limit-reset"];
    if (values.workspace) body.workspace_id = values.workspace;
    if (values["include-byok"]) body.include_byok_in_limit = true;
    if (values["no-include-byok"]) body.include_byok_in_limit = false;
    if (values.disabled) body.disabled = true;
    if (values.enabled) body.disabled = false;
    if (values.tag && values["clear-tags"]) throw new Error("use --tag or --clear-tags, not both");
    if (values.tag) body.tags = parseTags(values.tag);
    if (values["clear-tags"]) body.tags = [];
    const data = await api("PATCH", `/keys/${encodeURIComponent(positionals[0])}`, {
      auth: authFromValues(values),
      requiresManagement: true,
      body: await mergeExtra(body, values),
    });
    printResult(data);
    return 0;
  }

  if (sub === "delete") {
    const { values, positionals } = parseArgs(rest, {});
    if (!positionals[0]) throw new Error("hash required");
    const data = await api("DELETE", `/keys/${encodeURIComponent(positionals[0])}`, {
      auth: authFromValues(values),
      requiresManagement: true,
    });
    printResult(data, () => outln("deleted"));
    return 0;
  }

  throw new Error(`Unknown keys subcommand: ${sub}`);
}
