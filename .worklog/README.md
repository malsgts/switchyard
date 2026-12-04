# Work log

## About the build

| | |
|---|---|
| Stack | TypeScript on Node.js |
| Interface | Local browser app |
| Coding agent | Codex (GPT-6) |
| Agent feature | Local chat-completions model, with graph-based practice when unavailable |
| Extensions | Compare routes after a goal change and retain completion evidence |

## D1. Start with the organizer's taxonomy

- **When / area** Day 1, architecture.
- **Context** The participant works in Python and preferred TypeScript. The dashboard assigned Close.
- **Options considered** PHP or TypeScript on Node.js.
- **Choice and why** TypeScript fits the preference and lets a fresh checkout run the server with Node's native type stripping.
- **Agent's role** Codex checked the participant dashboard, copied the released kit and set up the repository.
- **Commits** See the D1 trailer.
- **Looking back** A minimum Node version is a reasonable cost for fewer moving parts.

## D2. Keep route changes explainable

- **When / area** Day 1, data model and coaching.
- **Context** The organizer supplies parent IDs. Some group technologies by domain and do not describe learning order.
- **Options considered** Interpret every parent as a prerequisite or curate explicit practice dependencies and display the original taxonomy separately.
- **Choice and why** Use explicit dependencies and store evidence by stable skill ID. Replanning can show additions, removals and retained evidence. A known target satisfies its branch.
- **Agent's role** Codex inspected all 100 nodes, designed the profile and isolated model suggestions from progress updates.
- **Commits** See D2 trailers.
- **Looking back** Generic catalog entries have less specific exercises. A coach can personalize them locally.

## D3. Preview goal changes before applying them

- **When / area** Day 1, interface and persistence.
- **Context** Learners should understand what a change of destination costs and which work carries over.
- **Options considered** Immediately replace the route, or preview a diff and apply the change explicitly.
- **Choice and why** Show added, removed and retained skills. Save the profile and evidence together in SQLite under a per-browser random ID. Revision checks protect concurrent tabs.
- **Agent's role** Codex implemented and exercised the app in a browser. A real 0.5B model produced valid JSON but an unhelpfully generic bridge. Increasing model quality is worth testing.
- **Commits** See D3 trailers.
- **Looking back** A preview adds one click and makes a mid-course change demonstrable.
