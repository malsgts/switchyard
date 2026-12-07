Use TypeScript on Node 24 or newer with native type stripping and no runtime dependencies. Preserve the organizer's skill IDs and distinguish taxonomy parents from prerequisites. Keep progress tied to demonstrated skills across goal changes. Use synthetic learner examples in tests and recordings.

Every model call goes through `Agent.run` in src/agent.ts with a validator and a deterministic fallback; never let a model response change progress without the learner's action, and never accept a skill id that is not in skills.json. Tests use the scripted endpoint in test/helpers.ts, never a live model. Keep API keys in the environment only: no keys in code, logs, traces or the database.

Run npm run check and npm test before handoff. Record significant choices in .worklog/README.md with their decision trailers (`Decision: D<n>`) in commit messages.
