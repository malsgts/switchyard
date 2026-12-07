# Work log

## About the build

| | |
|---|---|
| Stack | TypeScript on Node.js |
| Interface | Local browser app |
| Coding agent | Codex (GPT-6) for v1 (D1–D4); Claude (Opus 5.5) for the agent upgrade (D5–D8) |
| Agent feature | A tool-using coach on any OpenAI-compatible endpoint (local Qwen by default): brief → grounded targets, exercise adaptation, evidence review. Each job has a deterministic fallback, and every run is traced |
| Extensions | Brief → route, coach review of evidence, coach log with failure drill and circuit breaker, weekly-hours forecast, route map, Markdown export, route previews with retained evidence |

## D1. Start with the organizer's taxonomy

- **When / area** Day 1, architecture.
- **Context** The participant works in Python and preferred TypeScript. The dashboard assigned Close.
- **Options considered** PHP or TypeScript on Node.js.
- **Choice and why** TypeScript fits the preference and lets a fresh checkout run the server with Node's native type stripping.
- **Agent's role** Codex checked the participant dashboard, copied the released kit and set up the repository.
- **Commits** `430ad94`.
- **Looking back** A minimum Node version is a reasonable cost for fewer moving parts.

## D2. Keep route changes explainable

- **When / area** Day 1, data model and coaching.
- **Context** The organizer supplies parent IDs. Some group technologies by domain and do not describe learning order.
- **Options considered** Interpret every parent as a prerequisite or curate explicit practice dependencies and display the original taxonomy separately.
- **Choice and why** Use explicit dependencies and store evidence by stable skill ID. Replanning can show additions, removals and retained evidence. A known target satisfies its branch.
- **Agent's role** Codex inspected all 100 nodes, designed the profile and isolated model suggestions from progress updates.
- **Commits** `bb601f8`, `ccb86b3` and later D2 trailers.
- **Looking back** Generic catalog entries have less specific exercises. A coach can personalize them locally.

## D3. Preview goal changes before applying them

- **When / area** Day 1, interface and persistence.
- **Context** Learners should understand what a change of destination costs and which work carries over.
- **Options considered** Immediately replace the route, or preview a diff and apply the change explicitly.
- **Choice and why** Show added, removed and retained skills. Save the profile and evidence together in SQLite under a per-browser random ID. Revision checks protect concurrent tabs.
- **Agent's role** Codex implemented and exercised the app in a browser. A real 0.5B model produced valid JSON but an unhelpfully generic bridge. Increasing model quality is worth testing.
- **Commits** `ccb86b3` and later D3 trailers.
- **Looking back** A preview adds one click and makes a mid-course change demonstrable.

## D4. Keep the coach exercise and its pass condition together

- **When / area** Day 1, model integration and testing.
- **Context** A generated exercise needs to survive navigation, and its completion record needs to describe what the learner actually practiced.
- **Options considered** Display a transient response or save the validated exercise with the goal and skill.
- **Choice and why** Save the response with a revision check. Copy its pass condition into the evidence notebook on completion. Keep the previous exercise when inference fails.
- **Agent's role** Codex compared two real local Qwen model sizes, verified a Python-to-JavaScript Map exercise, recorded the live UI and repeated the workflow against an unavailable endpoint.
- **Commits** See D4 trailers.
- **Looking back** The 1.5B model gave a concrete exercise and observable result. The learner remains responsible for checking the answer.

## D5. Make the agent do the analysis, not just the wording

- **When / area** Day 4, agent feature.
- **Context** v1's coach rewrote one exercise. Judges score how much the agent changes the experience, and gap analysis was still manual checkbox work.
- **Options considered** A bigger single prompt; one model call that returns ids from the catalog in the prompt; a tool loop over the skill graph.
- **Choice and why** A tool loop (`search_skills`, `get_skill`) that turns a pasted brief into targets. The model never sees an id it did not get from a tool unless the provider lacks tool support, in which case the catalog goes in the prompt. A target counts only if its id is in `skills.json` and its quote appears in the brief, so invented skills and invented requirements are rejected before the learner sees them.
- **Agent's role** Claude reviewed v1 against the brief, proposed the direction and implemented `agent.ts`, `coach.ts` and `matcher.ts`.
- **Commits** See D5 trailers.
- **Looking back** Grounding by quotation is cheap and catches most hallucinations. It cannot catch a real quote mapped to the wrong skill, so the learner still confirms every target.

## D6. Treat model failure as a normal path, and make it visible

- **When / area** Day 4, reliability.
- **Context** v1 fell back silently. A learner could not tell why the coach was quiet, and a demo could not show the failure handling without stopping a server.
- **Options considered** Silent fallback; retries with backoff; validation with one repair turn, a circuit breaker and a visible trace.
- **Choice and why** Every job declares a validator and a fallback. An invalid answer gets one repair turn that quotes the validation error. Transport failures go straight to the fallback, because the learner is waiting. Three failures in a row open a 30 s circuit. Each run's trace is stored and shown on **Coach log**, with a one-shot failure drill (timeout, 503, prose, invented skills). Keys come from the environment only and never enter traces.
- **Agent's role** Claude wrote the runtime and a scripted endpoint for tests, covering 14 agent scenarios, including tool loops and providers that reject tools.
- **Commits** See D6 trailers.
- **Looking back** The drill is in-process and per server, which is fine for a local workspace and would need scoping on a shared deployment.

## D7. The coach reviews evidence, the learner decides

- **When / area** Day 4, progress check.
- **Context** "Tell when a step is done" was pure self-report.
- **Options considered** Let the model mark steps complete; ignore the model; review with learner override.
- **Choice and why** The coach compares the note with the pass condition. It returns `meets` (saved as coach-reviewed) or `needs_more` with one follow-up question, and the learner can still save the note as self-reported. Outages save as self-reported with the reason shown. The evidence notebook and export show which records were reviewed.
- **Agent's role** Claude implemented the flow and the tests for the probe → resubmit → saved path.
- **Commits** See D7 trailers.
- **Looking back** A review is advice about a note, not verification of the work. The badge says "coach reviewed", never "verified".

## D8. Show what a goal change costs in time

- **When / area** Day 4, learning path and extensions.
- **Context** The preview listed skills but not the effect on the learner's calendar.
- **Options considered** Per-lesson estimates; a flat estimate per skill with a Familiar discount.
- **Choice and why** A flat 4 h per practice skill (3 h when Familiar) and a weekly pace on the profile give a finish date. The preview shows the hours and date before and after. The route map is server-rendered SVG, so the strict CSP stays script-free. A Markdown export gives learners a copy for notes or a mentor.
- **Agent's role** Claude implemented the forecast, map and export, and checked the screens at desktop and mobile widths with a headless browser.
- **Commits** See D8 trailers.
- **Looking back** Flat estimates are honest about their precision. Calibrating them from recorded completion times would be the next step.

## D9. Record the demo with a script, and never with a stub model

- **When / area** Day 4, demo and tooling.
- **Context** The video must show the agent working. The agent's machines could not download model weights, and a scripted stub would look identical on screen.
- **Options considered** Record by hand; record against a stub; a recorder script that runs against whatever model the app is configured with.
- **Choice and why** `demo/record-demo.mjs` drives a fresh synthetic learner through every capability and the failure drill. Captions are chosen from what actually appears on screen, so a take without a model says so. The final take runs on the participant's machine against a local model.
- **Agent's role** Claude wrote and ran the recorder against the real app with no model, and declined to present stub output as model answers.
