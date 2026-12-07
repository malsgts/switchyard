// A scripted stand-in for an OpenAI-compatible endpoint.
export type Reply =
  | { content: string }
  | { tool_calls: { id?: string; function: { name: string; arguments: string } }[] }
  | Response
  | Error
  | ((body: any) => Reply);

export function scripted(...replies: Reply[]) {
  const calls: any[] = [];
  const request = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    calls.push({ body, headers: init?.headers });
    let reply = replies.length > 1 ? replies.shift()! : replies[0];
    while (typeof reply === "function") reply = reply(body);
    if (reply instanceof Error) throw reply;
    if (reply instanceof Response) return reply;
    return Response.json({ choices: [{ message: { role: "assistant", content: null, ...reply } }] });
  }) as typeof fetch;
  return { request, calls };
}
export const answer = (value: unknown) => ({ content: JSON.stringify(value) });
export const toolCall = (name: string, args: unknown) => ({
  tool_calls: [{ id: "c1", function: { name, arguments: JSON.stringify(args) } }],
});
export const local = { COACH_URL: "http://127.0.0.1:9/v1/chat/completions" };
