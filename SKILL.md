---
name: openrouter-cli
description: Use the `openrouter` CLI to call any OpenRouter API endpoint from the shell - chat / messages / responses (with server tools, web search, PDF input, prompt caching, reasoning budgets, tools, alignment rules), batches, embeddings, rerank, text-to-speech, speech-to-text, image + video generation, model + provider discovery, generation lookup, credits, activity, and full key / BYOK / guardrail / workspace (budgets) / observability / files / presets management. Pass `--json` on every command for machine-parseable output.
---

# openrouter-cli skill

`openrouter` is a zero-dependency Node CLI that wraps the OpenRouter API. It's
designed for both humans and LLM agents - every command supports `--json` for
clean piping, has stable exit codes, and reads stdin where useful.

## When to use this skill

TRIGGER when the user asks to:
- call OpenRouter from the shell, a script, or an agent loop
- pick a cheaper / faster / more reliable model or provider variant
- look up pricing, throughput, latency, or supported parameters for a model
- check credits, per-key spend, daily/weekly/monthly usage, or rate limits
- inspect or audit a specific generation (`gen-...` id) - input, output, cost,
  latency, finish reason
- run chat with web search, a PDF/file attachment, prompt caching, a reasoning
  budget, tools, or structured output
- generate an image, transcribe audio to text (STT), or synthesize speech (TTS)
- create / list / disable / delete OpenRouter API keys programmatically
- manage BYOK provider integrations, guardrails, workspaces, files, presets, or
  organization members
- inspect benchmarks, task classifications, and public usage datasets
- run large jobs as async batches at about half price
- browse server tools (web search, fetch, datetime, ...) and use them in chat
- set workspace budgets or send traces to an observability destination
- query management analytics
- submit structured Decisions requests, extract typed fields from text or PDFs, or retrieve hosted-container files
- log in to OpenRouter from a fresh machine (OAuth PKCE in the browser)

SKIP when the user is already using the OpenAI / Anthropic / Cohere SDKs
directly without OpenRouter, or when the work is purely about model selection
strategy without any actual API calls.

## Install

```bash
# Recommended
npm install -g @aaronjmars/openroutercli

# No install
npx -p @aaronjmars/openroutercli openrouter --help

# From source
git clone https://github.com/aaronjmars/openroutercli && cd openroutercli && npm link
```

Requires Node.js 22+. Once installed, two binaries are available: `openrouter`
and the shorter alias `or`.

## Authenticate

Three ways, in priority order. The first match wins:

1. `--key sk-or-...` flag on the command (overrides everything)
2. Env var: `OPENROUTER_API_KEY` (user) / `OPENROUTER_MANAGEMENT_KEY` (mgmt)
3. Stored key from `openrouter login` at `~/.config/openrouter/config.json`
   (`0600`)

```bash
# Browser OAuth (PKCE) - recommended for humans
openrouter login

# Save an existing key non-interactively
openrouter login --key sk-or-v1-...
echo "sk-or-v1-..." | openrouter login --stdin
openrouter login --no-browser    # SSH / headless - prints URL, you open it

# Inspect / forget
openrouter whoami
openrouter logout
```

### Two key slots: user vs management

OpenRouter has two key types. The CLI keeps a slot for each and routes per
command automatically.

| Slot | Used by | How to obtain |
| --- | --- | --- |
| **User key** | `chat`, `messages`, `responses`, `embed`, `rerank`, `speech`, `transcribe`, `image`, `video`, `files`, `presets` (read), `generation`, `credits`, `whoami`, `benchmarks`, `classifications`, `datasets`, `decisions`, `extract`, `containers`, `batches`, `tools` | OAuth (`openrouter login`) or paste from dashboard |
| **Management key** | `keys`, `byok`, `guardrails`, `workspaces`, `activity`, `analytics`, `observability`, `org members`, `org settings`, `auth-code`, `presets create/delete/restore` | Dashboard only - <https://openrouter.ai/settings/provisioning-keys>. Cannot be obtained via OAuth. Save with `openrouter login --management`. |

You can store both - they live side by side in the config file. `--key sk-or-...`
always wins over both. Inference commands prefer the user key; management
commands prefer the management key; either falls back to the other if the
preferred slot is empty.

## Output: streaming vs JSON

- TTY + interactive command → streams tokens to stdout, status to stderr.
- `--json` → parsed JSON to stdout, no streaming, no color, no spinners.
- Piped stdout (no `--json`) → still streams unless the command formats a
  table, in which case it switches to a stable text format.

For agents, **always pass `--json` and parse the response.** Stderr stays
clean for diagnostic messages.

## Exit codes

| code | meaning |
| --- | --- |
| 0 | success |
| 1 | usage error / unknown command / missing argument |
| 2 | API error (4xx / 5xx). Message format: `error: <status> <message>` on stderr. |
| 3 | no API key configured |
| 4 | async job ended in failed/cancelled state (e.g. `video wait`) |

Set `OPENROUTER_DEBUG=1` to print stack traces.

## Common commands

### Inference

```bash
# Streaming chat (default in TTY)
openrouter chat "Write a haiku about caching" -m anthropic/claude-sonnet-4.5

# One-shot, JSON for scripts
openrouter --json chat "Reply: ok" -m openai/gpt-4o-mini --no-stream

# From stdin
echo "summarize this" | openrouter chat -m openai/gpt-4o-mini

# Multimodal
openrouter chat "What's in this picture?" -m google/gemini-2.5-flash --image ./photo.jpg
openrouter chat "Caption this" -m openai/gpt-4o --image https://example.com/cat.png

# Strict structured output (JSON schema, strict mode)
openrouter chat "Pick 3 fruits" -m openai/gpt-4o-mini \
  --schema '{"type":"object","properties":{"fruits":{"type":"array","items":{"type":"string"}}},"required":["fruits"],"additionalProperties":false}'

# Tool calling
openrouter chat "What is 2+2?" -m openai/gpt-4o-mini \
  --tool '{"name":"add","parameters":{"type":"object","properties":{"a":{"type":"number"},"b":{"type":"number"}},"required":["a","b"]}}' \
  --tool-choice required --raw

# Reasoning: effort level, an explicit token budget, or reason-but-hide
openrouter chat "tricky question" -m anthropic/claude-sonnet-4.5 --reasoning high
openrouter chat "prove it" -m openai/gpt-5-mini --reasoning-max-tokens 2000
openrouter chat "quick" -m openai/gpt-5-mini --reasoning-exclude

# Server tools (run by OpenRouter): web search, fetch, datetime, ... (`openrouter tools list`)
openrouter chat "what shipped in the news today?" -m openai/gpt-4o-mini --server-tool web_search
openrouter chat "what day is it?" -m openai/gpt-4o-mini --server-tool 'datetime={"timezone":"UTC"}'
# Load big tool sets lazily: mark tools deferred, let the router search them
openrouter chat "..." -m openai/gpt-4o-mini --tool @tools.json --defer-loading \
  --deferred-tools '{"protocol":"v1","search":{"type":"bm25","max_results":5}}'
# messages: remote MCP servers OpenRouter calls for the model (needs --deferred-tools)
openrouter messages "..." -m anthropic/claude-sonnet-4.5 --deferred-tools '{"protocol":"v1","profile":"universal"}' \
  --mcp-server '{"name":"docs","url":"https://example.com/mcp"}'

# Legacy web plugin (deprecated upstream, still works); engine + domain filters
openrouter chat "latest on X" -m openai/gpt-4o-mini --web --web-engine exa --web-domains reuters.com,apnews.com

# Alignment plugin: enforce (block) or audit rules on the reply
openrouter chat "..." -m openai/gpt-4o-mini --rule "Never offer a discount." --alignment-mode enforce

# Attach a PDF / file and parse it
openrouter chat "summarize this" -m google/gemini-2.5-flash --file ./report.pdf --pdf-engine mistral-ocr

# Prompt caching: automatic (top-level cache_control, optional 1h TTL) or explicit breakpoints
openrouter chat "answer from the doc" -m anthropic/claude-sonnet-4.5 -s "$(cat big-context.txt)" --cache --cache-ttl 1h
openrouter chat "answer from the doc" -m anthropic/claude-sonnet-4.5 -s "$(cat big-context.txt)" --cache-system
# OpenAI explicit caching (GPT-5.6+): 30m or 12h TTL, marks the system prompt (else the prompt);
# works on chat and responses, 12h writes bill at a higher rate
openrouter chat "answer from the doc" -m openai/gpt-5.6 -s "$(cat big-context.txt)" --cache-ttl 12h
# Response cache (X-OpenRouter-Cache): free repeat responses for identical requests
openrouter chat "fixed prompt" -m openrouter/auto --response-cache

# Tracing, sessions, priority: works on chat / messages / responses
openrouter chat "..." -m openai/gpt-4o-mini --session-id run-42 --user u_123 \
  --trace '{"trace_id":"t1","span_name":"plan"}' --service-tier priority

# Image output from a chat model; predicted output for faster edits
openrouter chat "draw a fox" -m google/gemini-2.5-flash-image --modalities text,image --json
openrouter chat "fix the typo" -m openai/gpt-4o-mini --prediction @draft.md

# Sampling / output controls
openrouter chat "..." -m openai/gpt-4o-mini --top-a 0.2 --logprobs --top-logprobs 5

# Escape hatch: merge extra body fields, or send a fully-formed body
openrouter chat "..." -m openai/gpt-4o-mini --extra '{"transforms":["middle-out"]}'
openrouter chat --body @request.json

# Provider routing / fallback models
openrouter chat "..." -m primary/model --models fallback1/m,fallback2/m
openrouter chat "..." -m anthropic/claude-sonnet-4.5 --provider '{"order":["Google","Anthropic"]}'

# Interactive REPL
openrouter chat -i -m openrouter/auto
# Inside the REPL: /model <id>, /reset, /exit

# Anthropic-format and OpenAI Responses API are also available
openrouter messages "..." -m anthropic/claude-sonnet-4.5 --thinking-budget 2000
openrouter messages "..." -m anthropic/claude-sonnet-4.5 --compaction summarize   # also returns a signed conversation summary to replay later
openrouter messages "..." -m anthropic/claude-sonnet-4.5 --thinking adaptive --effort high --speed fast
openrouter messages "..." -m anthropic/claude-sonnet-4.5 --provider '{"order":["Anthropic"]}' --plugins @plugins.json
openrouter responses "..." -m openai/gpt-4o-mini --stop "END,STOP" --store --include reasoning.encrypted_content
openrouter responses "..." -m openai/gpt-5-mini --verbosity low --truncation auto
openrouter responses "..." -m openai/gpt-5-mini --context-management '[{"type":"compaction","compact_threshold":200000}]'   # server-side compaction of long inputs

# Batches: async jobs at ~half price (chat, responses, messages, embeddings)
openrouter batches create --endpoint chat -m openai/gpt-4o-mini --file reqs.jsonl --callback-url https://example.com/webhook   # {custom_id, body} per line
openrouter batches wait <id> && openrouter batches results <id> -o out.jsonl   # pages through GET /batches/{id}/results
openrouter batches create --endpoint chat -m google/gemini-3.8-flash --input gs://bucket/reqs.jsonl   # input already in your storage (gs:// or bq://), allowlisted Vertex BYOK only
openrouter batches cancel <id>   # stop a running batch; 403 = cancel not enabled for the org, 409 = already ended, 404 = wrong id

# Embeddings (text or images), rerank
openrouter embed -m openai/text-embedding-3-small "hello" "world"
openrouter embed -m <multimodal-embed-model> "a cat" --image ./cat.png
openrouter rerank models                                            # list rerank models + prices
openrouter rerank -m cohere/rerank-v3.5 --query "italian food" -d pizza -d sushi -d pasta

# Text to speech (mp3 by default, pcm for HeyGen Voice + Gemini TTS which only return pcm): tone, multi-speaker, voice cloning
openrouter speech "Hello there" -m elevenlabs/eleven-v4 --voice <voice> -o out.mp3
openrouter speech "Welcome back" -m openai/gpt-4o-mini-tts --voice alloy --instructions "warm, slow"
openrouter speech -m google/gemini-2.5-flash-preview-tts --turns @dialogue.json   # [{text, voice}]
openrouter speech "Hi" -m <cloning-model> --ref ./sample.wav --ref-text "words in the sample"
openrouter speech "Hello" -m elevenlabs/eleven-v4 --voice <voice> --async   # job; then: speech job <id> --wait
openrouter speech "Hello" -m elevenlabs/eleven-v4 --voice <voice> --delivery url --json   # signed download url, valid up to 24h
openrouter speech "speech in one track, music in one track" -m <model> --ref ./clip.mp3 --separate-tracks -o clip.mp3
#   splits an existing clip into tracks (speaker, sfx, bgm): writes clip-1-speaker.mp3 ...; models with separate_tracks in `speech models <id>`

# Speech to text: file or URL, speaker labels, key terms, word timestamps
openrouter transcribe models [author/slug]                          # STT models: formats, timestamps, diarize
openrouter transcribe ./clip.wav -m openai/gpt-4o-transcribe        # alias: stt
openrouter transcribe --url https://example.com/call.mp3 -m elevenlabs/scribe-v2 --diarize
openrouter transcribe ./talk.mp3 -m elevenlabs/scribe-v2 --keyterms OpenRouter,BYOK --timestamps word
openrouter transcribe ./standup.m4a -m openai/gpt-4o-transcribe --prompt "Team standup about BYOK routing"

# Image generation (writes image-0.png, ...): tier or exact size, reference images
openrouter image "a red bike on a beach" -m google/gemini-2.5-flash-image -o bike.png
# Async job: returns at once, outputs come back as signed URLs (treat them as secrets)
openrouter image "a red bike" -m <image-model> --async && openrouter image job <jobId> --wait
openrouter image "a red bike" -m google/gemini-2.5-flash-image --response-format url   # signed hosted URL (24h) instead of a file
openrouter image "same bike, at night" -m google/gemini-2.5-flash-image --image ./bike.png --resolution 2K
# Animated GIF (2-64 frames, 20-2000 ms each) and a markup overlay guiding an edit (openai/gpt-image-2.6-*)
openrouter image "a spinning coin" -m openai/gpt-image-2.6-flare --format gif --frames 8 --frame-ms 100 -o coin.gif
openrouter image "put a hat here" -m openai/gpt-image-2.6-flare --image ./cat.png --markup ./circle.png
openrouter image "now make it red" -m openai/gpt-image-2.6-flare --image ./hat.png --edit-details @edit.json   # continue an edit (data[].image_edit_details)

# Video jobs: frames, references, audio, extend
openrouter video create "a sunset over mountains" -m google/veo-3 --resolution 1080p --audio
openrouter video create "she turns and smiles" -m <video-model> --first-frame ./start.png --ref ./style.png
openrouter video wait <jobId> && openrouter video download <jobId> -o out.mp4
openrouter video create "keep going" -m <video-model> --extend <jobId>
openrouter video create "make it night" -m <video-model> --ref video:./clip.mp4 --task edit   # edit | extend | generate (supported_tasks)
openrouter video create "a fox" -m <video-model> --quality low    # low = fast, on models with supported_qualities
```

### Discovery & pricing

```bash
# Browse / filter / sort the catalog
openrouter models                                       # all (~430)
openrouter models --filter sonnet --sort prompt         # local sort, cheapest first
openrouter models --order intelligence-high-to-low      # server-side ranking
openrouter models --sort latency --max-latency 300      # live p50 latency/throughput columns
openrouter models --sort throughput --min-throughput 200
openrouter models --order newest                        # newest first, adds a created column
openrouter models --min-cyber-index 50 --max-price 2    # Artificial Analysis index bounds (0-100):
                                                        # intelligence, coding-agent, agentic, cyber, decision, legal, ...
openrouter models --min-coding-agent-index 40 --order coding-agent-high-to-low   # AA Coding Agent Index (the old coding index is retired)
openrouter models --free                                # only :free models
openrouter models --input-modalities image              # image-INPUT (vision) models
openrouter models --output-modalities image             # image-OUTPUT models
openrouter models user --order newest                   # account-filtered models, server-side sort
openrouter models user --client codex                   # models the named harness offers (claude_code|claude_desktop|codex); honors --harness-models guardrails
openrouter models --supported tools                     # filter by capability
openrouter models --endpoints /api/v1/messages          # only models served on these API paths (csv, all must match)
# Full detail for one model: pricing breakdown, architecture, supported params,
# API paths it is served on, reasoning config, supported voices
openrouter models show anthropic/claude-sonnet-4.5

# Supported request parameters (undocumented endpoint, may change)
openrouter models parameters openai/gpt-4o --provider openai

# Compare provider variants for one model - find the best one (status column too)
openrouter models endpoints anthropic/claude-sonnet-4.5 --sort throughput --best
openrouter models endpoints openai/gpt-4o-mini --sort latency
openrouter models endpoints openai/gpt-4o-mini --sort prompt
openrouter benchmarks --task-type coding --max-results 20   # also cyber, legal, finance-and-accounting, multilingual, decision ...
openrouter classifications --window 7d
openrouter datasets daily --period week --category programming
openrouter analytics meta
openrouter analytics query --metrics total_usage --dimensions api_key_tag --tag-key team --start 2026-12-01T00:00:00Z --end 2026-12-07T00:00:00Z   # spend per team tag
openrouter decisions --model typesafe/jev-1.13 --state '...' --questions @questions.json   # alias: systemone
openrouter decisions --model <vision-decider> --state '...' --image ./chart.png --questions @q.json
openrouter decisions --model typesafe/jev-1.14 --state '... image: logo' --assets '{"logo":"./logo.png"}' --questions @q.json
openrouter extract -m scaledown/extract --state '...' --fields '{"invoice":{"type":"text"}}'   # alpha; alias: extractions
# models: cloudflare/clairic (all field types, up to 4 images, no PDF), scaledown/extract and inception/mercury-decide (text + list only)
openrouter extract -m scaledown/extract --assets '{"doc":"./invoice.pdf"}' --fields @fields.json   # file-only (state = asset key)
openrouter containers list <container-id>

# Supporting metadata
openrouter providers                                    # all providers
openrouter embed models                                 # embedding models
openrouter image models                                 # image gen models
openrouter speech models                                # TTS models (voice count, formats, providers)
openrouter speech models speechify/simba-3.5            # one TTS model: voices, formats, providers
openrouter video models                                 # video gen models
openrouter zdr                                          # ZDR-eligible endpoints
openrouter tools list                                   # server tools catalog (openrouter:*)
openrouter tools get web_search                         # params, engines, pricing
```

### Account / spend / runs

```bash
openrouter credits                       # total balance + total usage
openrouter whoami                        # label, usage, rate limit, budgets, data regions
openrouter generation gen-1234567890     # full per-request metadata + cost
openrouter generation gen-1234567890 --content   # + the input/output content
openrouter generation feedback gen-1234567890 --category incorrect_response --comment "..."

# Product feedback to the OpenRouter team (outward: only when the user asks; no key needed)
openrouter feedback --type friction --impact worked_around --summary "..." --details "..." [--anonymous]

# Activity (management key required) - daily aggregates per endpoint
openrouter activity --date 2026-04-28
openrouter activity --api-key-hash <hash>
openrouter activity --group-by workspace
```

NOTE: `activity` only covers **completed UTC days** in the last 30 days.
Today's data isn't queryable until tomorrow. There's no per-request log
endpoint - the only way to inspect a specific in-flight request is by
`generation <id>` if you saved the id at call time.

`generation` lookups have a short propagation delay after the request
completes (the CLI retries a 404 once). Ids must look like `gen-...`.

### Key management (management key required)

```bash
openrouter keys list                     # expired keys hidden; --include-expired shows them
openrouter keys list --creator <user_id>  # only keys that org member created
openrouter keys list --tag team:billing   # only keys with that tag (`team` = any value)
openrouter keys create "agent key" --tag team:billing --tag beta   # up to 5 key[:value] tags
openrouter keys update <hash> --tag team:growth   # replaces all tags; --clear-tags removes them
openrouter keys tags list                          # org tag keys, locks, approved values (org management key)
openrouter keys tags create team --value billing,growth --lock   # members may use only these values
openrouter keys tags delete team                   # also strips the tag from every key
openrouter keys create "agent key" --limit 25 --limit-reset monthly --expires-at 2026-12-31T00:00:00Z
openrouter keys get <hash>
openrouter keys update <hash> --name "renamed" --limit 50
openrouter keys update <hash> --disabled
openrouter keys update <hash> --workspace <uuid>   # move the key to another workspace
openrouter keys delete <hash>
```

The full `sk-or-v1-...` secret is returned **only once** in the `create`
response - capture it then.

### Guardrails / workspaces / org

```bash
openrouter guardrails list
openrouter guardrails create "no-paid-models" --allowed-providers "" --enforce-zdr
openrouter guardrails update <id> --verified-zdr       # only ZDR endpoints with independently verified zero retention
openrouter guardrails update <id> --limit-usd 10 --reset-interval daily --include-byok
openrouter guardrails update <id> --regions europe --builtin-filters email:redact,secrets:block --no-paid-training
openrouter guardrails update <id> --allow-safety-retention-openai --allow-safety-retention-google --no-allow-safety-retention-other
openrouter guardrails update <id> --harness-models      # codex/claude harnesses only see their vendor's models
openrouter guardrails update <id> --no-allow-provisional-providers   # exclude unreviewed (provisional) providers
openrouter guardrails assign-key <id> <key-hash>      # up to 500 hashes per call
openrouter guardrails assignments --members --workspace <uuid>   # org keys list every workspace otherwise

# Typed policies (budget | model-availability | moderation | capacity = per-minute rate limits,
# org-scoped management key); --default --move-existing on create moves the old default's assignments;
# --workspace is required,
# --account works on workspace-wide policies instead
openrouter guardrails policies list --type budget --workspace <uuid>
openrouter guardrails policies list --account
openrouter guardrails policies get <id> --type moderation --workspace <uuid>
openrouter guardrails policies create "daily-10" --type budget --workspace <uuid> \
  --config '{"limit_usd":10,"reset_interval":"daily","include_byok_in_budgets":false}'
openrouter guardrails policies update <id> --type model-availability --workspace <uuid> \
  --name "eu-only" --config '{"allowed_data_regions":["europe"]}'   # PUT: replaces name + config
openrouter guardrails policies assignment key <key-hash> --type budget --workspace <uuid>
openrouter guardrails policies assign member <user-id> <policy-id> --type budget --workspace <uuid> [--unassign]
# --unassign of the last explicit policy also opts the subject out of the workspace default;
# assign the default policy id again to undo that

openrouter workspaces list
openrouter workspaces create "staging" --slug staging --default-text-model openai/gpt-4o-mini
openrouter workspaces update staging --disable-tools web_search --broadcast --io-logging-rate 0.1
openrouter workspaces add-members <id|slug> <user_id> [<user_id>...]
openrouter workspaces members <id|slug>             # org accounts only
openrouter workspaces budgets staging               # spend caps per interval
openrouter workspaces budgets set staging monthly --limit 100   # lifetime > monthly > weekly > daily
openrouter workspaces budgets delete staging monthly
openrouter workspaces delete <id|slug>

# Observability destinations (Langfuse, Datadog, ...): secrets masked in tables
openrouter observability list                        # alias: obs
openrouter observability create "langfuse" --type langfuse --config @langfuse.json

openrouter org members                               # org accounts only
openrouter org settings --filtered-catalog true      # /models shows only models the key can use
openrouter org settings --tag-policy '{"is_tags_required_on_new_keys":true,"required_tag_keys":["team"],"is_admin_defined_keys_only":true}'
#   same --tag-policy on `workspaces update <id>`; replaced as a whole
```

### BYOK provider integrations (management key required)

Bring-your-own-key: register upstream provider secrets so OpenRouter routes
through your own provider accounts.

```bash
openrouter byok list
openrouter byok create --provider anthropic --api-key sk-ant-... --name "my anthropic" --fallback
openrouter byok update <id> --allowed-models "anthropic/claude-sonnet-4.5" --disabled
openrouter byok update <id> --region europe --zdr true --byok-only
openrouter byok update <id> --exclusive --allowed-models "anthropic/claude-sonnet-4.5"   # only this key serves those models
openrouter byok get <id>
openrouter byok delete <id>
```

The `--api-key` flag is the upstream provider secret (never echoed back).

### Files, presets (user key; presets create/delete/restore need a management key)

```bash
# Files - backing store for file/PDF inputs
openrouter files upload ./report.pdf [--workspace <uuid>] [--provider openai|anthropic]
openrouter files list
openrouter files download <file_id> -o report.pdf
openrouter files delete <file_id>
openrouter files usage [--workspace <uuid>]   # bytes stored vs the storage cap

# Presets - saved config profiles. Invoke via @preset/<slug> as a model.
openrouter presets list [--offset N] [--limit N] [--workspace <uuid>]   # --workspace works on every presets subcommand
openrouter presets get <slug>
openrouter presets versions <slug> [--offset N] [--limit N]
openrouter presets create <slug> --api chat --body @preset.json   # existing slug = new version
openrouter presets create <slug> --body @preset.json --workspace <uuid>   # into another workspace
openrouter presets delete <slug>    # archive: stops resolving, hidden from list; slug stays taken
openrouter presets restore <slug>   # re-activate an archived preset (same designated version)
```

### Raw escape hatch

For any endpoint that doesn't have a first-class subcommand yet (or new
endpoints OpenRouter ships):

```bash
openrouter request GET /credits
openrouter request POST /chat/completions --body @body.json
openrouter request POST /chat/completions --body - < body.json     # stdin
openrouter request GET /models --query category=programming --query supported_parameters=tools
openrouter request POST /audio/speech --body @speech.json --binary out.mp3
openrouter request GET /key --header "X-Custom: value"
```

## Patterns for agents

### Pipe to jq

```bash
openrouter --json models --filter sonnet | jq -r '.data[].id'
openrouter --json chat "Say hi" -m openrouter/auto | jq -r '.choices[0].message.content'
openrouter --json credits | jq '.data.total_credits - .data.total_usage'
```

### Fail fast

```bash
if ! openrouter --json chat "..." -m model > /tmp/r.json; then
  echo "API call failed (exit $?)" >&2
  exit 1
fi
```

### Save the gen id for later audit

```bash
out=$(openrouter --json chat "..." -m openai/gpt-4o-mini)
gen_id=$(echo "$out" | jq -r '.id')
echo "$out" | jq -r '.choices[0].message.content'
# ...later, after ~30s...
openrouter generation "$gen_id" --content
```

### Pick the best provider variant before locking it in

```bash
# Cheapest provider for a given model
openrouter --json models endpoints openai/gpt-4o-mini --sort prompt --best \
  | jq -r '.data.endpoints[0] | "\(.provider_name): $\(.pricing.prompt)/tok"'

# Highest throughput provider
openrouter --json models endpoints anthropic/claude-sonnet-4.5 --sort throughput --best \
  | jq -r '.data.endpoints[0] | "\(.provider_name) @ \(.throughput_last_30m.p50) tok/s"'
```

### Check spend on a specific key

```bash
openrouter --json keys get <hash> | jq '.data | {usage, usage_daily, limit_remaining}'
```

## Pitfalls and gotchas

- **`--json` must come BEFORE the subcommand** for the global pre-parser to
  pick it up reliably. `openrouter --json chat ...` (correct), `openrouter
  chat ... --json` also works but is slightly less robust with positionals.
- **Generation lookups have ~30s lag.** Don't poll faster than that - you'll
  just get 404.
- **Activity is daily-aggregated and only covers completed UTC days.** A
  query for today returns `400 Date must be within the last 30 (completed)
  UTC days`.
- **Speech (`/audio/speech`) only takes the TTS model ids** that
  `openrouter speech models` lists; any other id returns `Model X does not exist`.
- **`auth-code` requires a Clerk session JWT** despite the OpenAPI spec
  suggesting any management key works. Treat that subcommand as best-effort
  until OpenRouter aligns server behavior with the spec.
- **`rate_limit` field is deprecated** by OpenRouter and may show as
  `-1 req / 10s`. Surfaced verbatim.
- **Management keys cannot do inference.** If you only have a management key
  saved and run `openrouter chat`, OpenRouter rejects with `401 User not
  found`. Save a user key too.

## Configuration reference

| flag | env | default |
| --- | --- | --- |
| `-k, --key` | `OPENROUTER_API_KEY` (alias `OPENROUTER_KEY`) / `OPENROUTER_MANAGEMENT_KEY` | from config |
| `--base-url` | `OPENROUTER_BASE_URL` | `https://openrouter.ai/api/v1` |
| `--referer` | `OPENROUTER_REFERER` | `https://github.com/aaronjmars/openroutercli` |
| `--title` | `OPENROUTER_TITLE` | `X-OpenRouter-Title` app display name |
| `--categories` | `OPENROUTER_CATEGORIES` | `X-OpenRouter-Categories` attribution |
| `--json` | - | off |
| `-q, --quiet` | - | off |
| `-V, --version` | - | prints version, exits |
| - | `NO_COLOR` (alias `OPENROUTER_NO_COLOR`) | colors on in TTY |
| - | `OPENROUTER_DEBUG=1` | off |

Config file location: `$XDG_CONFIG_HOME/openrouter/config.json` (defaults to
`~/.config/openrouter/config.json`). Created with `0700` dir / `0600` file.

## Help

Every command has its own `--help`:

```bash
openrouter --help
openrouter chat --help
openrouter models --help
openrouter keys --help
openrouter guardrails --help
# ...etc
```

Repository: <https://github.com/aaronjmars/openroutercli>
OpenRouter docs: <https://openrouter.ai/docs>
