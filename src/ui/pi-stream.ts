function assistantText(message: { role?: string; content?: unknown } | undefined): string {
  if (message?.role !== "assistant") return "";
  const content = message.content;
  if (typeof content === "string") return content;
  return Array.isArray(content)
    ? content.filter(part => part?.type === "text").map(part => part.text).join("")
    : "";
}

export function piStream(log: (message: string) => void) {
  let pending = "";
  let raw = "";
  let final = "";
  let deltas = "";
  let thinking = "";
  let timer: ReturnType<typeof setTimeout> | undefined;

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    const snippet = thinking.replace(/\s+/g, " ").trim();
    if (snippet) log("[thinking] " + snippet);
    thinking = "";
  }

  function consume(line: string) {
    let event;
    try { event = JSON.parse(line); }
    catch { raw += line; return; }
    if (typeof event?.type !== "string") { raw += line; return; }
    const update = event.assistantMessageEvent ?? event;
    switch (update.type) {
      case "thinking_delta":
      case "reasoning_delta":
        if (typeof update.delta !== "string") break;
        thinking += update.delta;
        if (thinking.length >= 180 || thinking.includes("\n")) flush();
        else timer ??= setTimeout(flush, 400);
        break;
      case "tool_execution_start":
      case "tool_call": {
        flush();
        const args = update.args ?? update.arguments;
        const detail = [update.toolName ?? update.name, args?.pattern, args?.path]
          .filter(Boolean).join(" ").replace(/\s+/g, " ").slice(0, 200);
        if (detail) log("[tool] " + detail);
        break;
      }
      case "message_start":
        if (event.message?.role === "assistant") deltas = "";
        break;
      case "text_delta":
        flush();
        if (typeof update.delta === "string") deltas += update.delta;
        break;
      case "message_end":
        flush();
        if (event.message?.role === "assistant") {
          final = assistantText(event.message) || deltas;
          deltas = "";
        }
        break;
      case "agent_end":
        flush();
        if (Array.isArray(event.messages)) {
          const last = event.messages.findLast((m: { role?: string }) => m?.role === "assistant");
          final = assistantText(last) || deltas || final;
          deltas = "";
        }
        break;
    }
  }

  return {
    write(chunk: string) {
      const lines = (pending + chunk).split("\n");
      pending = lines.pop()!;
      for (const line of lines) consume(line + "\n");
    },
    finish() {
      if (pending) consume(pending);
      flush();
      return deltas || final || raw;
    },
  };
}
