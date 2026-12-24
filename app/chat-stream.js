const maxBytes = 1024 * 1024;

class IncompleteResponseError extends Error {}

function invalid() {
  throw Error("The model sent an invalid response.");
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    // JSON parse errors can include private text from the model.
    invalid();
  }
}

const object = (value) =>
  !!value && typeof value === "object" && !Array.isArray(value);

// SSE events end on a blank line. A transport chunk can split a UTF-8
// character, a CRLF, a field, or the middle of a tool argument.
async function* events(body, signal) {
  if (!body?.getReader) invalid();
  const reader = body.getReader();
  const cancel = () => reader.cancel().catch(() => {});
  signal?.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0,
    partial = "",
    data = "",
    lastCR = false;
  try {
    while (true) {
      signal?.throwIfAborted();
      let chunk;
      try {
        chunk = await reader.read();
      } catch (error) {
        // A read can reject with AbortError even when the deadline fired.
        signal?.throwIfAborted();
        if (error?.name === "TimeoutError") throw error;
        // A dropped connection is an early end, just like EOF before a finish.
        break;
      }
      signal?.throwIfAborted();
      const { done, value } = chunk;
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw Error("The model response was too large.");
      let text = decoder.decode(value, { stream: true });
      if (!text) continue;
      if (lastCR && text[0] === "\n") text = text.slice(1);
      lastCR = text.endsWith("\r");
      let start = 0;
      for (const sep of text.matchAll(/\r\n?|\n/g)) {
        const line = partial + text.slice(start, sep.index);
        partial = "";
        start = sep.index + sep[0].length;
        if (line.startsWith("data:") || line === "data") {
          data += "\n" + line.slice(line[5] === " " ? 6 : 5);
        } else if (/^event:\s*error\s*$/i.test(line)) {
          throw Error("The model stream failed.");
        } else if (!line && data) {
          signal?.throwIfAborted();
          if (data.trim() === "[DONE]") return;
          yield parse(data);
          data = "";
        }
      }
      partial += text.slice(start);
    }
  } finally {
    signal?.removeEventListener("abort", cancel);
    // Do not wait for accounting frames, [DONE], or a remote disconnect.
    cancel();
    reader.releaseLock();
  }
}

function appendTool(call, part) {
  if (
    !object(part) ||
    (part.index !== undefined && part.index !== 0) ||
    (part.type != null && part.type !== "function")
  )
    throw Error("Unsupported tool request.");
  if (part.id != null) {
    if (typeof part.id !== "string" || (call.id && call.id !== part.id))
      throw Error("Unsupported tool request.");
    call.id = part.id;
  }
  const fn = part.function ?? {};
  if (!object(fn)) invalid();
  for (const key of ["name", "arguments"]) {
    if (fn[key] == null) continue;
    if (typeof fn[key] !== "string") invalid();
    call.function[key] += fn[key];
  }
  // Some providers require a signature on the tool in the next turn.
  if (part.extra_content != null) call.extra_content = part.extra_content;
}

async function readMessage(response, signal, onText, label = "the model") {
  const type = response.headers?.get?.("content-type") ?? "";
  if (!/^\s*text\/event-stream\s*(?:;|$)/i.test(type)) {
    signal?.throwIfAborted();
    let result;
    try {
      result = await response.json();
    } catch {
      signal?.throwIfAborted();
      throw Error("Invalid response from " + label + ".");
    }
    signal?.throwIfAborted();
    const choice = result?.choices?.[0];
    const message = choice?.message;
    if (!message) return message;
    // Some gateways omit finish_reason. When present, it must match the
    // reply before we save an answer in history or dispatch a tool.
    const expected = message.tool_calls?.length ? "tool_calls" : "stop";
    if (
      !Array.isArray(result.choices) ||
      result.choices.length !== 1 ||
      result.error != null ||
      result.type === "error" ||
      choice.error != null ||
      (choice.index !== undefined && choice.index !== 0) ||
      (choice.finish_reason !== undefined &&
        choice.finish_reason !== expected) ||
      message.error != null ||
      message.refusal ||
      (message.role != null && message.role !== "assistant") ||
      message.function_call != null ||
      (message.tool_calls != null && !Array.isArray(message.tool_calls))
    )
      invalid();
    return message;
  }

  const message = { role: "assistant", content: null };
  let call, generation;
  for await (const chunk of events(response.body, signal)) {
    signal?.throwIfAborted();
    if (chunk?.error != null || chunk?.type === "error")
      throw Error("The model stream failed.");
    if (!Array.isArray(chunk?.choices)) invalid();
    if (!chunk.choices.length) continue; // usage only
    if (chunk.id != null) {
      generation ??= chunk.id;
      if (typeof chunk.id !== "string" || generation !== chunk.id) invalid();
    }
    const [choice] = chunk.choices;
    if (
      chunk.choices.length !== 1 ||
      !object(choice) ||
      choice.error != null ||
      (choice.index !== undefined && choice.index !== 0)
    )
      invalid();
    const delta = choice.delta ?? {};
    if (
      !object(delta) ||
      choice.message != null ||
      delta.error != null ||
      delta.function_call != null ||
      delta.refusal ||
      (delta.role != null && delta.role !== "assistant")
    )
      invalid();

    for (const key of ["content", "reasoning", "reasoning_content"]) {
      if (delta[key] == null) continue;
      if (typeof delta[key] !== "string") invalid();
      message[key] = (message[key] ?? "") + delta[key];
    }
    if (delta.reasoning_details != null) {
      if (!Array.isArray(delta.reasoning_details)) invalid();
      message.reasoning_details ??= [];
      for (const detail of delta.reasoning_details)
        message.reasoning_details.push(detail);
    }
    if (delta.tool_calls != null) {
      if (!Array.isArray(delta.tool_calls) || delta.tool_calls.length > 1)
        throw Error("Unsupported tool request.");
      if (delta.tool_calls.length) {
        call ??= {
          id: "",
          type: "function",
          function: { name: "", arguments: "" },
        };
        appendTool(call, delta.tool_calls[0]);
      }
    }
    if (delta.content) onText?.(message.content);
    signal?.throwIfAborted();

    // Even valid JSON may be followed by another tool, an error, or more
    // arguments. Only an explicit, matching finish reason commits the choice.
    if (choice.finish_reason == null) continue;
    if (call) {
      if (
        choice.finish_reason !== "tool_calls" ||
        !call.id.trim() ||
        !call.function.name.trim() ||
        !object(parse(call.function.arguments))
      )
        throw Error("Unsupported tool request.");
      message.tool_calls = [call];
    } else if (choice.finish_reason !== "stop") invalid();
    return message;
  }
  throw new IncompleteResponseError("The model response ended early.");
}

module.exports = { events, readMessage, IncompleteResponseError };
