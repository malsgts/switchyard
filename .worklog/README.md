# Work log

## About your build

| | |
|---|---|
| Stack you built in | TypeScript on Node.js 24 (native type stripping, no runtime dependencies) |
| Interface (API, CLI, UI, other) | Local browser UI, server-rendered HTML |
| Coding agent(s) and model(s) | Codex (GPT-6) for D1–D4 and the D10 review; Claude (Opus 5.5) for D5–D10 fixes |
| LLM used in the agent feature | Any OpenAI-compatible endpoint; local Qwen2.5 Instruct through Ollama or llama.cpp by default |
| Extensions built, if any | Brief → route with grounded quotes; coach review of evidence; coach log with failure drill and circuit breaker; weekly-hours forecast and time delta on goal change; SVG route map; Markdown export; route previews with retained evidence; captioned demo recorder |

## Decisions

### D1. Start with the organizer's taxonomy

- **When:** day 1
- **Area:** architecture
- **Context:** the participant works in Python, and the dashboard assigned Close.
- **Options considered:** PHP; TypeScript on Node.js.
- **Choice:** TypeScript on Node.js, starting from the official skill graph.
- **Why:** it fits the participant's preference, and Node's native type stripping lets a fresh checkout run the server without a build step. Trade-off: a minimum Node version.
- **Agent's role:** Codex checked the participant dashboard, copied the released kit and set up the repository.
- **Commits:** `430ad94`
- **Looking back:** same choice. A minimum Node version is a reasonable cost for fewer moving parts.

---

### D2. Keep route changes explainable

- **When:** day 1
- **Area:** data model, coaching
- **Context:** the organizer supplies parent IDs. Some group technologies by domain and do not describe learning order.
- **Options considered:** treat every parent as a prerequisite; curate explicit practice dependencies and show the taxonomy separately.
- **Choice:** explicit dependencies, with evidence stored by stable skill ID.
- **Why:** replanning can then show additions, removals and retained evidence, and a known target satisfies its branch. Trade-off: generic catalog entries get less specific exercises.
- **Agent's role:** Codex inspected all 100 nodes, designed the profile and kept model suggestions apart from progress updates.
- **Commits:** `bb601f8`, `ccb86b3`, `c46b101`
- **Looking back:** same choice. A coach can personalize the generic exercises.

---

### D3. Preview goal changes before applying them

- **When:** day 1
- **Area:** interface, persistence
- **Context:** learners should see what a change of destination costs and which work carries over.
- **Options considered:** replace the route immediately; preview a diff and apply it explicitly.
- **Choice:** show added, removed and retained skills, then apply on confirmation. Profile and evidence are saved together in SQLite under a per-browser random ID, and revision checks protect concurrent tabs.
- **Why:** a mid-course change becomes understandable and demonstrable. Trade-off: one extra click.
- **Agent's role:** Codex built the flow and exercised it in a browser. A real 0.5B model produced valid JSON but a generic bridge, which pointed to testing a larger model.
- **Commits:** `ccb86b3`, `c46b101`
- **Looking back:** same choice. D8 later added the time cost to the preview.

---

### D4. Keep the coach exercise and its pass condition together

- **When:** day 1
- **Area:** model integration, testing
- **Context:** a generated exercise needs to survive navigation, and its completion record should describe what was actually practiced.
- **Options considered:** show a transient response; save the validated exercise with its goal and skill.
- **Choice:** save it with a revision check, copy its pass condition into the evidence on completion, and keep the previous exercise when inference fails.
- **Why:** evidence stays meaningful after goal changes. Trade-off: the learner still checks their own answer.
- **Agent's role:** Codex compared two local Qwen sizes, verified a Python-to-JavaScript Map exercise, recorded the UI, and repeated the flow against an unavailable endpoint.
- **Commits:** `c46b101`
- **Looking back:** same choice. The 1.5B model gave a concrete exercise and an observable result.

---

### D5. Make the agent do the analysis, not just the wording

- **When:** day 4
- **Area:** agent feature
- **Context:** the v1 coach rewrote one exercise, and gap analysis was still manual checkbox work.
- **Options considered:** a bigger single prompt; one call with the whole catalog in the prompt; a tool loop over the skill graph.
- **Choice:** a tool loop (`search_skills`, `get_skill`) that turns a pasted brief into targets. A target counts only if its ID is in `skills.json` and its quote appears in the brief. If the provider rejects tools, the catalog goes into the prompt instead. Catalog skills the brief names but the model skipped are added as pre-checked "also named" targets.
- **Why:** invented skills and invented requirements are rejected before the learner sees them, and the offline matcher gives the same shape of answer without a model. Trade-off: a real quote mapped to the wrong skill still gets through, so the learner confirms every target.
- **Agent's role:** the participant asked for a different, more innovative proposal. Claude reviewed v1 against the brief, proposed this direction, and wrote `agent.ts`, `coach.ts` and `matcher.ts`.
- **Commits:** `2e1330b`, `22266d9`, `fc7c4a9`
- **Looking back:** live runs with qwen2.5:7b fired 37 tool calls in one turn and dropped skills the brief named outright, which led to the tool budget (D6) and the "also named" union. Deterministic recall plus model reasoning works better than either alone. With more time, evaluate it on a set of real job posts.

---

### D6. Treat model failure as a normal path, and make it visible

- **When:** day 4
- **Area:** reliability, agent setup
- **Context:** v1 fell back silently. A learner could not tell why the coach was quiet, and a demo could not show the failure handling without stopping a server.
- **Options considered:** silent fallback; retries with backoff; validation with one repair turn, a circuit breaker and a visible trace.
- **Choice:** every job declares a validator and a fallback. An invalid answer gets one repair turn that quotes the error, and transport failures fall back at once. Three failures in a row open a 30 s circuit. Traces are stored and shown on **Coach log**, with a one-shot failure drill. Keys come from the environment only.
- **Why:** a learner is waiting, so retrying a dead endpoint costs more than a fallback. The trace makes failure handling inspectable. Trade-off: the drill is per server process.
- **Agent's role:** Claude wrote the runtime and a scripted endpoint for tests covering 14 agent scenarios.
- **Commits:** `8e54e00`, `22266d9`, `fc7c4a9`
- **Looking back:** same choice. The drill would need per-user scoping on a shared deployment.

---

### D7. The coach reviews evidence, the learner decides

- **When:** day 4
- **Area:** progress check
- **Context:** "tell when a step is done" was pure self-report.
- **Options considered:** let the model mark steps complete; ignore the model; review with learner override.
- **Choice:** the coach returns `meets` (saved as coach reviewed) or `needs_more` with one follow-up question. The learner can always save as self-reported, and outages save as self-reported with the reason shown.
- **Why:** the model adds a second look without taking control of progress. Trade-off: a review judges a note, not the work itself, so the badge says "coach reviewed", never "verified".
- **Agent's role:** Claude built the flow and the probe → resubmit → saved tests.
- **Commits:** `2e1330b`, `22266d9`, `fc7c4a9`
- **Looking back:** same choice.

---

### D8. Show what a goal change costs in time

- **When:** day 4
- **Area:** learning path, interface
- **Context:** the challenge page asks how long a path will take, and the preview listed skills but not the effect on the calendar.
- **Options considered:** per-lesson estimates; a flat estimate per skill with a discount for Familiar.
- **Choice:** 4 h per practice skill (3 h when Familiar) and a weekly pace on the profile give a finish date. The preview shows hours and dates before and after. The route map is server-rendered SVG, and routes export as Markdown.
- **Why:** flat estimates are honest about their precision, and the strict CSP stays script-free. Trade-off: no calibration yet.
- **Agent's role:** Claude built the forecast, map and export, and checked the screens at desktop and mobile widths in a headless browser.
- **Commits:** `22266d9`, `fc7c4a9`
- **Looking back:** calibrate estimates from recorded completion times next.

---

### D9. Record the demo with a script, and never with a stub model

- **When:** day 4
- **Area:** tooling, demo
- **Context:** the video must show the agent working. The agent's machines could not download model weights, and a scripted stub would look identical on screen.
- **Options considered:** record by hand; record against a stub; a recorder that runs against whatever model the app is configured with.
- **Choice:** `demo/record-demo.mjs` drives a fresh synthetic learner through every capability and the failure drill. Its captions are chosen from what actually appears on screen.
- **Why:** repeatable takes, and a take without a model says so. Trade-off: the final take has to run on the participant's machine.
- **Agent's role:** Claude wrote the recorder, ran it against the real app with no model, and declined to present stub output as model answers.
- **Commits:** `8638f35`
- **Looking back:** same choice.

---

### D10. Review the agent's work with a second agent before submitting

- **When:** day 5
- **Area:** agent setup, testing
- **Context:** the coach had passed its own tests and a live take, but both were written by the same agent that built it.
- **Options considered:** submit as tested; review by hand; ask a different coding agent to review the diff since v1.
- **Choice:** the participant ran Codex over the 11 commits since v1, and Claude fixed all four findings, each with a regression test. (1) A real quote could support the wrong skill: quotes now have to name the skill. (2) Skills a brief rules out ("Kubernetes is out of scope") came back through the matcher: negated clauses are now detected, and those skills are rejected everywhere. (3) Failure drills were shared by all learners: they are now scoped to the profile that armed them, and simulated failures no longer count toward the shared circuit breaker. (4) The route map dropped family links within one column: they are drawn as side arcs.
- **Why:** the two P1s were exactly the kind of plausible-but-wrong gap the grounding checks were meant to stop, and neither agent's own tests had covered them. Trade-off: one more round of changes close to the deadline.
- **Agent's role:** Codex reviewed and wrote the findings; Claude verified each against the code before fixing. A second Codex pass caught two regressions in those fixes. Negation ruled out the whole clause ("Deploy Go services without Kubernetes" lost Go), so each cue now reaches only its own side, up to a comma or "and". Quotes matched inside words ("Java" in "JavaScript"), so they now have to match whole words. A third pass found that lists ("without Docker and Kubernetes") and "not using" escaped the exclusion. Cues now carry across "and", "or" and commas that join skill names, and Claude also tested further phrasings (", not Jenkins", "no Jenkins", "a plus, not required") before handing back. Known limit: "no Kubernetes experience required, we will teach it" still reads as ruling Kubernetes out.
- **Commits:** `a14d00b`
- **Looking back:** worth doing earlier, after the first live-model run rather than after the final take.

## Anything else

- **Late entries for D5–D7.** These entries landed in `fc7c4a9`, after their first code commits in the same session (`8e54e00`, `2e1330b`, `22266d9`). The template asks for the entry in the same commit or earlier. History was not rewritten to fix this; D9 follows the rule.
- **Trailer position.** In the day 4 commits, the `Decision:` trailers come before co-author attribution lines rather than on the very last line, except in `8638f35`. `git log --grep="Decision: Dn"` finds them all.
- **Reformatted entries.** This file was reformatted to the starter template's fields on day 4. The content of D1–D4 is unchanged.
- **Session logs.** `.worklog/session.jsonl` is the redacted v1 Codex session. `.worklog/session-claude.jsonl` was reconstructed by the agent from the chat, because the chat app keeps no exportable log.
- **Limitations.** Local, single-device workspace; evidence is self-reported or coach reviewed, never verified; flat time estimates.
