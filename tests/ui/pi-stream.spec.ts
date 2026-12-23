import { expect, it } from "vitest";
import { piStream } from "../../src/ui/pi-stream.js";

it("logs split Pi updates live and returns only the final assistant text", () => {
  const logs: string[] = [];
  const stream = piStream(line => logs.push(line));
  const update = (type: string, delta: string) =>
    JSON.stringify({ type: "message_update", assistantMessageEvent: { type, delta } }) + "\n";
  const events = update("thinking_delta", "Checking") + update("reasoning_delta", " files")
    + JSON.stringify({ type: "tool_execution_start", toolName: "read", args: { path: "index.html" } }) + "\n";
  for (const char of events) stream.write(char);
  expect(logs).toEqual(["[thinking] Checking files", "[tool] read index.html"]);
  const message = { role: "assistant", content: [{ type: "text", text: "answer" }] };
  stream.write(update("text_delta", "answer") + JSON.stringify({ type: "message_end", message }) + "\n");
  stream.write(JSON.stringify({ type: "agent_end", messages: [message] }));
  expect(stream.finish()).toBe("answer");
});

it("accepts plain JSON or text deltas without a final newline", () => {
  const stream = piStream(() => {});
  stream.write('{"summary":"game"}');
  expect(stream.finish()).toBe('{"summary":"game"}');
  const partial = piStream(() => {});
  partial.write('{"type":"text_delta","delta":"a"}\n{"type":"text_delta","delta":"b"}');
  expect(partial.finish()).toBe("ab");
});
