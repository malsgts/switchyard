# Switchyard

Switchyard builds a learning route from the skills a developer already has and the project they want to ship. Change the destination and inspect the difference before committing to a new path. Completed practice stays in the evidence notebook and counts again when the skill returns.

Built in **TypeScript on Node.js** for Proxify’s *Go beyond your stack*. The [49-second screen recording](demo/switchyard.mp4) follows a fictional Python developer from a typed API to a deployment project, including a real local model response and an unavailable model endpoint.

## Run locally

Use Node.js 24 or newer. From the repository root run `npm start` and open the [local workspace](http://127.0.0.1:4317). The server uses built-in Node modules. A new browser profile starts with an editable example learner, Alex.

For development, run `npm ci`, `npm run check` and `npm test`. Integration tests create their own temporary database and loopback server.

## Try the full workflow

1. Open **Profile**, change the experience and add Docker at the Independent level. Save the profile.
2. Open **Route**. The typed API goal credits PostgreSQL and orders the remaining practice. JavaScript supports both TypeScript and Node.js.
3. Under **Adapt this exercise**, ask for a ten-minute JavaScript Map exercise based on Python dictionaries. A valid model response saves the personalized task, its pass condition and its connection to existing knowledge.
4. Do the exercise. Use **Record completion** to document what you observed. The next skill becomes active.
5. Open **Edit goal** and choose **Deploy a service with confidence**. Inspect the preview, then apply the change. Docker and Git count toward the new goal. **Evidence** keeps the completed JavaScript exercise and its original pass condition. Switching back restores the credit.
6. Try a custom project by editing its goal and target skills. The catalog contains all 100 starter skills, and the editor also accepts a custom target.

## Local AI coach

The app runs without a model. To enable personalized coaching, install Ollama, run its local service, and use `ollama pull qwen2.5:1.5b`. The default endpoint is `http://127.0.0.1:11434/v1/chat/completions`. On **Ask coach**, the app sends the learner’s goal, work experience, skill levels, next skill and request to the configured loopback endpoint. A valid response changes the current exercise. Only the learner can mark it complete.

Alternatively, point the app at a local llama.cpp server. This was the configuration used for the recording, with the official Qwen2.5-1.5B-Instruct Q4_K_M model loaded from a local file.

```sh
llama-server -m ./qwen2.5-1.5b-instruct-q4_k_m.gguf --alias switchyard --host 127.0.0.1 --port 18376
# In a second terminal
COACH_URL=http://127.0.0.1:18376/v1/chat/completions COACH_MODEL=switchyard npm start
```

To reproduce an outage, stop the model process and ask for another adaptation. The original or last saved exercise stays usable, and Switchyard explains the fallback. A connection error, timeout, unsuccessful status, or invalid response leaves the route and evidence intact. The application performs no model downloads.

## How the planner works

The organizer's taxonomy supplies stable IDs and skill families. An explicit practice dependency table orders supported learning sequences. For example, Express.js requires a Node.js exercise, while a taxonomy classification such as Kotlin’s Android parent does not become a blanket requirement. Independently known or advanced targets satisfy their branch. Learners at the Familiar level still practice. Goals outside the curated exercises use a project-based task that the local model can adapt.

A route change is a preview until applied. Profile revisions prevent stale tabs or delayed model responses from overwriting newer work. An opaque, browser-specific cookie selects the learner's SQLite record. Runtime data is stored in the ignored file `data/switchyard.sqlite`; `SWITCHYARD_DB` overrides it, and `PORT` changes the HTTP port. This is a local, single-device workspace. Evidence is self-reported and retained until the local database is removed.

## Review materials

- [Decision log](.worklog/README.md)
- [Redacted build session](.worklog/session.jsonl) containing the participant request, assistant updates and tool-event timeline. Tool arguments, tool outputs and account metadata are omitted.
- [Agent configuration](AGENTS.md)
- [Official challenge brief](CHALLENGE.md) and [original starter repository](https://github.com/proxify-hackathons/go-beyond-your-stack-starter)
