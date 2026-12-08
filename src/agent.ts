// A small agent runtime for any OpenAI-compatible chat endpoint.
// Every run either returns a validated model answer or a deterministic
// fallback, and records a trace that explains which one happened and why.

export const faults = [
  "none",
  "timeout",
  "server_error",
  "malformed",
  "invent",
] as const;
export type Fault = (typeof faults)[number];
export const failures = [
  "disabled",
  "circuit_open",
  "timeout",
  "unreachable",
  "http_error",
  "invalid_json",
  "schema",
  "tool_loop",
] as const;
export type Failure = (typeof failures)[number];
export type TraceEvent = {
  kind: "model" | "tool" | "repair" | "fault" | "fallback";
  note: string;
  ms?: number;
};
export type Tool = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  run(args: Record<string, unknown>): unknown;
};
export type Invalid = { invalid: string };
export type AgentTask<T> = {
  name: string;
  system: string;
  input: unknown;
  /** Input used when the provider rejects tool definitions. */
  toollessInput?: unknown;
  tools?: Tool[];
  maxTokens: number;
  parse(raw: Record<string, unknown>): T | Invalid;
  fallback(): T;
  /** A plausible but wrong answer, used by the "invent" fault. */
  invented: Record<string, unknown>;
};
export type Run<T> = {
  task: string;
  source: "model" | "offline";
  value: T;
  failure?: Failure;
  trace: TraceEvent[];
};
/** Per-run options: a drill armed by one learner applies only to their run. */
export type RunOptions = { fault?: Fault };
export type AgentOptions = {
  request?: typeof fetch;
  env?: Record<string, string | undefined>;
};
type ToolCall = {
  id?: string;
  function: { name: string; arguments: string | Record<string, unknown> };
};
type Message = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
};

class AgentError extends Error {
  failure: Failure;
  constructor(failure: Failure, note: string) {
    super(note);
    this.failure = failure;
  }
}
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];
/** Real small models can fire dozens of searches; keep the loop bounded. */
const MAX_TOOL_ROUNDS = 2;
const MAX_CALLS_PER_ROUND = 6;
const BREAKER_THRESHOLD = 3;

export const isInvalid = (value: unknown): value is Invalid =>
  typeof value === "object" && value !== null && "invalid" in value;

/** Pulls the first JSON object out of a reply, tolerating code fences. */
export function readJson(content: string): Record<string, unknown> {
  const start = content.indexOf("{"),
    end = content.lastIndexOf("}");
  if (start < 0 || end < start)
    throw new AgentError("invalid_json", "Reply contained no JSON object");
  try {
    const value = JSON.parse(content.slice(start, end + 1));
    if (typeof value !== "object" || value === null || Array.isArray(value))
      throw new Error();
    return value;
  } catch {
    throw new AgentError("invalid_json", "Reply was not valid JSON");
  }
}

export class Agent {
  #request: typeof fetch;
  #env: Record<string, string | undefined>;
  #failures = 0;
  #openUntil = 0;

  constructor(options: AgentOptions = {}) {
    this.#request = options.request ?? fetch;
    this.#env = options.env ?? process.env;
  }

  config():
    | { ok: true; url: URL; model: string; key?: string; timeout: number }
    | { ok: false; reason: string } {
    const raw =
      this.#env.COACH_URL ?? "http://127.0.0.1:11434/v1/chat/completions";
    if (raw === "off") return { ok: false, reason: "COACH_URL is off" };
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return { ok: false, reason: "COACH_URL is not a URL" };
    }
    const local = url.protocol === "http:" && LOOPBACK.includes(url.hostname);
    if (!local && url.protocol !== "https:")
      return {
        ok: false,
        reason: "COACH_URL must use https or a loopback address",
      };
    const timeout = Number(this.#env.COACH_TIMEOUT_MS ?? 45_000);
    return {
      ok: true,
      url,
      model: this.#env.COACH_MODEL ?? "qwen2.5:1.5b",
      key: this.#env.COACH_API_KEY || undefined,
      timeout: Number.isFinite(timeout) && timeout > 0 ? timeout : 45_000,
    };
  }

  describe() {
    const config = this.config();
    return config.ok
      ? config.model + " at " + config.url.host
      : "Coach off: " + config.reason;
  }

  breaker() {
    return {
      failures: this.#failures,
      openUntil: this.#openUntil > Date.now() ? this.#openUntil : 0,
    };
  }

  reset() {
    this.#failures = 0;
    this.#openUntil = 0;
  }

  async run<T>(task: AgentTask<T>, options: RunOptions = {}): Promise<Run<T>> {
    const trace: TraceEvent[] = [];
    // The drill replaces only the first request; repairs reach the real model.
    const drill = { fault: options.fault ?? "none" };
    const simulated = drill.fault !== "none";
    const offline = (failure: Failure, note: string): Run<T> => {
      // A drill says nothing about the provider's health, so it never trips the breaker.
      if (!simulated && failure !== "disabled" && failure !== "circuit_open") {
        this.#failures += 1;
        if (this.#failures >= BREAKER_THRESHOLD) {
          this.#openUntil = Date.now() + 30_000;
          note += "; coach paused for 30 s after " + this.#failures + " failures";
        }
      }
      trace.push({ kind: "fallback", note });
      return { task: task.name, source: "offline", value: task.fallback(), failure, trace };
    };
    const config = this.config();
    if (!config.ok) return offline("disabled", config.reason);
    if (this.#openUntil > Date.now())
      return offline("circuit_open", "Coach paused after repeated failures");

    const deadline = Date.now() + config.timeout;
    let tools = task.tools ?? [];
    const messages: Message[] = [
      { role: "system", content: task.system },
      { role: "user", content: JSON.stringify(task.input) },
    ];
    let repairs = 1,
      toolTurns = 0,
      attempt = 0;
    try {
      for (;;) {
        attempt += 1;
        // Once the tool budget is spent, ask for the answer without tools.
        const final = toolTurns >= MAX_TOOL_ROUNDS;
        let reply: Message;
        try {
          reply = await this.#complete(config, task, final ? flatten(messages) : messages, final ? [] : tools, deadline, trace, attempt, drill);
        } catch (error) {
          // Some local servers reject tool definitions; retry once with the
          // catalog in the prompt instead of failing the whole run.
          if (
            error instanceof AgentError &&
            error.message === "HTTP 400" &&
            tools.length &&
            toolTurns === 0
          ) {
            trace.push({ kind: "repair", note: "Provider rejected tools; retrying with the catalog in the prompt" });
            tools = [];
            messages[1] = { role: "user", content: JSON.stringify(task.toollessInput ?? task.input) };
            continue;
          }
          throw error;
        }
        if (reply.tool_calls?.length) {
          if (final || !tools.length)
            throw new AgentError("tool_loop", "Kept calling tools after the tool budget was spent");
          toolTurns += 1;
          messages.push(reply);
          reply.tool_calls.forEach((call, index) => {
            const id = call.id ?? "call_" + toolTurns + "_" + index;
            const tool = tools.find((t) => t.name === call.function.name);
            let output: unknown;
            if (index >= MAX_CALLS_PER_ROUND) {
              messages.push({ role: "tool", tool_call_id: id, content: JSON.stringify({ error: "Skipped: at most " + MAX_CALLS_PER_ROUND + " calls per round" }) });
              return;
            }
            try {
              const args =
                typeof call.function.arguments === "string"
                  ? JSON.parse(call.function.arguments || "{}")
                  : call.function.arguments;
              output = tool ? tool.run(args ?? {}) : { error: "Unknown tool" };
            } catch {
              output = { error: "Arguments were not valid JSON" };
            }
            const text = JSON.stringify(output);
            trace.push({
              kind: "tool",
              note:
                call.function.name + "(" +
                clip(typeof call.function.arguments === "string" ? call.function.arguments : JSON.stringify(call.function.arguments), 80) +
                ") → " + clip(text, 120),
            });
            messages.push({ role: "tool", tool_call_id: id, content: text });
          });
          const skipped = reply.tool_calls.length - MAX_CALLS_PER_ROUND;
          if (skipped > 0) trace.push({ kind: "tool", note: "Skipped " + skipped + " more call(s) over the per-round limit" });
          if (toolTurns >= MAX_TOOL_ROUNDS) {
            trace.push({ kind: "repair", note: "Tool budget spent; asking for the final answer" });
            messages.push({ role: "user", content: "You have used your tool calls. Reply now with the final JSON only." });
          }
          continue;
        }
        let problem: string;
        try {
          const parsed = task.parse(readJson(reply.content));
          if (!isInvalid(parsed)) {
            this.#failures = 0;
            return { task: task.name, source: "model", value: parsed, trace };
          }
          problem = parsed.invalid;
        } catch (error) {
          if (!(error instanceof AgentError)) throw error;
          problem = error.message;
        }
        if (repairs-- <= 0) throw new AgentError("schema", problem);
        // Feed the validation error back once: small models often fix it.
        trace.push({ kind: "repair", note: "Rejected: " + problem });
        messages.push(
          { role: "assistant", content: reply.content.slice(0, 2000) },
          { role: "user", content: "Your answer was rejected: " + problem + ". Reply with corrected JSON only." },
        );
      }
    } catch (error) {
      if (error instanceof AgentError) return offline(error.failure, error.message);
      return offline("unreachable", "Unexpected error while calling the coach");
    }
  }

  async #complete<T>(
    config: { url: URL; model: string; key?: string },
    task: AgentTask<T>,
    messages: Message[],
    tools: Tool[],
    deadline: number,
    trace: TraceEvent[],
    attempt: number,
    drill: { fault: Fault },
  ): Promise<Message> {
    const started = Date.now();
    const fault = drill.fault;
    drill.fault = "none";
    if (fault !== "none") trace.push({ kind: "fault", note: "Simulated " + fault.replace("_", " ") });
    let response: Response;
    try {
      response = await this.#send(fault, task, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(config.key ? { Authorization: "Bearer " + config.key } : {}),
        },
        signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
        body: JSON.stringify({
          model: config.model,
          temperature: 0.2,
          max_tokens: task.maxTokens,
          messages,
          ...(tools.length
            ? {
                tools: tools.map(({ name, description, parameters }) => ({
                  type: "function",
                  function: { name, description, parameters },
                })),
              }
            : { response_format: { type: "json_object" } }),
        }),
      }, config.url);
    } catch (error) {
      const timedOut =
        error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      const note = timedOut ? "Timed out" : "Model endpoint unreachable";
      trace.push({ kind: "model", note: "Attempt " + attempt + ": " + note, ms: Date.now() - started });
      throw new AgentError(timedOut ? "timeout" : "unreachable", note);
    }
    const ms = Date.now() - started;
    if (!response.ok) {
      trace.push({ kind: "model", note: "Attempt " + attempt + ": HTTP " + response.status, ms });
      throw new AgentError("http_error", "HTTP " + response.status);
    }
    let message: Partial<Message> | undefined;
    try {
      message = (await response.json())?.choices?.[0]?.message;
    } catch {
      message = undefined;
    }
    if (!message || (typeof message.content !== "string" && !message.tool_calls?.length)) {
      trace.push({ kind: "model", note: "Attempt " + attempt + ": unreadable response", ms });
      throw new AgentError("invalid_json", "Response had no message");
    }
    trace.push({
      kind: "model",
      note: "Attempt " + attempt + ": " + (message.tool_calls?.length ? message.tool_calls.length + " tool call(s)" : "answer"),
      ms,
    });
    return {
      role: "assistant",
      content: message.content ?? "",
      ...(message.tool_calls?.length ? { tool_calls: message.tool_calls } : {}),
    };
  }

  async #send<T>(fault: Fault, task: AgentTask<T>, init: RequestInit, url: URL) {
    const reply = (content: string) =>
      Response.json({ choices: [{ message: { role: "assistant", content } }] });
    switch (fault) {
      case "timeout":
        throw new DOMException("Simulated timeout", "TimeoutError");
      case "server_error":
        return new Response("Simulated overload", { status: 503 });
      case "malformed":
        return reply("Sure! Here is a great plan for you: practice daily.");
      case "invent":
        return reply(JSON.stringify(task.invented));
      default:
        return this.#request(url, init);
    }
  }
}

/**
 * Rewrites tool turns as plain text so a final, tool-free request is valid
 * for providers that reject tool messages without tool definitions.
 */
function flatten(messages: Message[]): Message[] {
  return messages.map((m) =>
    m.role === "tool"
      ? { role: "user", content: "Tool result: " + m.content }
      : m.tool_calls?.length
        ? {
            role: "assistant",
            content: "Calling " + m.tool_calls.map((c) => c.function.name + " " + (typeof c.function.arguments === "string" ? c.function.arguments : JSON.stringify(c.function.arguments))).join("; "),
          }
        : m,
  );
}

export function clip(text: string, max: number) {
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}
