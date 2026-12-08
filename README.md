# Switchyard

Switchyard builds a learning route from the skills a developer already has and the work they want to do next. Paste a job post or project brief and a coach agent turns it into grounded targets from Proxify's skill graph. Practice in small, checkable steps and let the coach review what you observed. Change destination at any time: the preview shows what leaves, what carries over and how the finish date moves.

**Demo video (1:47):** [watch on YouTube](https://youtu.be/kGc5844fIwI) · [demo/switchyard.mp4](demo/switchyard.mp4), recorded with `demo/record-demo.mjs` against a local qwen2.5:7b.

Built in **TypeScript on Node.js** (Proxify *Go beyond your stack*, Close tier from a Python home stack). It has no runtime dependencies: just `node:http`, `node:sqlite` and native type stripping.

## Run locally

Use Node.js 24 or newer.

```sh
npm start            # http://127.0.0.1:4317
npm ci && npm run check && npm test   # development
```

A new browser profile starts with an editable synthetic learner, Alex. The app works with no model at all: every agent feature has a deterministic fallback.

## The five capabilities

| Capability | Where to see it |
|---|---|
| Skill profile | **Profile**: name, experience, skills at Familiar/Independent/Advanced, weekly practice hours. The goal is a role, a project or a stack. |
| Gap analysis | **Edit goal → start from a brief**. The coach maps the text to catalog skills, and you add or remove targets before previewing. The route shows what is missing, already skilled or proven. |
| Learning path | **Route**: ordered practice steps from explicit prerequisites, a route map, hour estimates and a finish date. |
| Progress check | **Record completion**: the coach checks your note against the pass condition, asks one follow-up if needed, then the next step becomes active. **Preview changes** shows added, removed and retained skills, banked evidence and the time delta before a goal change. |
| Agent feature | Brief → route, exercise adaptation and evidence review, plus the **Coach log**, which shows every tool call, retry and fallback, and has a failure drill. |

## The coach agent

`src/agent.ts` is a small runtime for any OpenAI-compatible chat endpoint. Each job in `src/coach.ts` declares a system prompt, optional tools, a strict output validator and a fallback:

- **Brief → route.** A tool loop with `search_skills` and `get_skill` over the 100-skill catalog. A proposed target is accepted only when its id exists in the catalog and its quote appears in the brief. Invented ids and invented quotes are rejected. The fallback is a deterministic matcher (`src/matcher.ts`) with aliases such as k8s, Postgres and GKE.
- **Adapt exercise.** Rewrites the current exercise around the learner's focus and known skills. A validated answer is saved with the goal it belongs to.
- **Review evidence.** Compares the learner's note with the pass condition and returns `meets` or `needs_more` plus a follow-up question. The learner can always save the note as self-reported, so the coach never blocks progress.

When a call fails:

| Failure | What happens |
|---|---|
| Timeout, unreachable endpoint, HTTP error | Graph-based exercise, offline matcher or a self-reported save, plus a plain-language reason in the UI |
| Prose, malformed JSON, wrong schema, invented skills | One repair turn that feeds the validation error back, then the fallback |
| Provider rejects tool definitions (HTTP 400) | Retried once with the catalog in the prompt instead of tools |
| Endless tool calls | Stopped after four rounds |
| Three failures in a row | Circuit opens for 30 s, so learners stop waiting on a dead model |

Every run is stored in the `agent_runs` table (last 100 per learner) and shown under **Coach log**. The **Failure drill** there makes the next model request time out, return 503, answer in prose or invent skills, so each path can be shown live.

### Choosing a model

| Variable | Default | Notes |
|---|---|---|
| `COACH_URL` | `http://127.0.0.1:11434/v1/chat/completions` (Ollama) | Any OpenAI-compatible endpoint. Plain `http` is accepted only for loopback; use `off` to disable. |
| `COACH_MODEL` | `qwen2.5:1.5b` | |
| `COACH_API_KEY` | none | Sent as a bearer token to hosted providers. Read from the environment only; never stored or logged. |
| `COACH_TIMEOUT_MS` | `45000` | Budget for a whole run, including tool rounds and repair. |

```sh
# Local, with Ollama
ollama pull qwen2.5:7b && COACH_MODEL=qwen2.5:7b npm start

# Local, with llama.cpp (tool calls need --jinja)
llama-server -m ./qwen2.5-7b-instruct-q4_k_m.gguf --jinja --alias switchyard --port 18376
COACH_URL=http://127.0.0.1:18376/v1/chat/completions COACH_MODEL=switchyard npm start

# Hosted, OpenAI-compatible
COACH_URL=https://<provider>/v1/chat/completions COACH_MODEL=<model> COACH_API_KEY=<key> npm start
```

If a small model's tool calls are unreliable, try a 7B model. Either way, the repair turn, the grounding checks and the tool-less retry keep bad answers out of the route.

## How the planner works

The organizer's taxonomy supplies stable ids and skill families. A separate, explicit practice-dependency table orders learning. For example, Express.js needs a Node.js exercise, but Kotlin's Android parent never becomes a blanket requirement. The route map draws dependencies as solid lines and families as dashed lines. Independent or Advanced knowledge satisfies a branch; Familiar learners still practice, with a quarter less time planned. Evidence is stored by skill id, so it counts again whenever the skill returns to a route.

A route change is a preview until applied. Profile revisions stop stale tabs or slow model responses from overwriting newer work. An opaque, browser-specific cookie selects the learner's SQLite record in the ignored `data/switchyard.sqlite` (`SWITCHYARD_DB` overrides it; `PORT` changes the port). This is a local, single-device workspace that only answers on loopback.

## Extensions

- Brief → route with grounded quotes, and an offline matcher
- Coach review of evidence, with coach-reviewed and self-reported badges
- Coach log with agent traces, a circuit breaker and a failure drill
- Weekly-hours forecast, and the time cost of a goal change in the preview
- Route map (server-rendered SVG, no client JavaScript)
- Markdown export of the route and evidence
- Route previews with retained evidence (v1)

## Recording the demo

`demo/record-demo.mjs` drives a fresh synthetic learner through every capability and the failure drill, with captions, and saves `demo/recording/switchyard-demo.mp4`. Captions follow what actually happened, so a run without a model is labeled as such.

```sh
npm i --no-save playwright@1 && npx playwright install chromium   # first time only
node demo/record-demo.mjs
```

## Project layout

```
src/planner.ts   taxonomy, practice dependencies, route planning, forecast
src/matcher.ts   deterministic skill matching (agent tool + offline fallback)
src/agent.ts     OpenAI-compatible agent runtime: tools, validation, repair, breaker, faults
src/coach.ts     the three coaching jobs and their output contracts
src/server.ts    HTTP routes, SQLite persistence, revision checks
src/view.ts      server-rendered HTML, route map, Markdown export
test/            node:test suites with a scripted model endpoint
```

## Review materials

- [Decision log](.worklog/README.md)
- [Redacted build session, v1 (Codex)](.worklog/session.jsonl)
- [Redacted build session, v2 agent upgrade (Claude)](.worklog/session-claude.jsonl)
- [Agent configuration](AGENTS.md)
- [Official challenge brief](CHALLENGE.md) and [original starter repository](https://github.com/proxify-hackathons/go-beyond-your-stack-starter)
