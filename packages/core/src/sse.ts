export interface SseEvent { event: string | null; data: string }

const MAX_BUFFER = 32 * 1024 * 1024;

/** Splits a byte stream into lines. Handles characters and line endings cut across chunks. */
export async function* readLines(body: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    if (buffer.length > MAX_BUFFER) throw new Error("Provider sent a line that is too long");
    let start = 0;
    for (;;) {
      const nl = buffer.indexOf("\n", start);
      if (nl < 0) break;
      yield buffer.slice(start, buffer[nl - 1] === "\r" && nl > start ? nl - 1 : nl);
      start = nl + 1;
    }
    if (start) buffer = buffer.slice(start);
  }
  buffer += decoder.decode();
  if (buffer) yield buffer.endsWith("\r") ? buffer.slice(0, -1) : buffer;
}

export async function* readSse(body: AsyncIterable<Uint8Array>): AsyncGenerator<SseEvent> {
  let event: string | null = null;
  let data: string[] = [];
  for await (const line of readLines(body)) {
    if (line === "") {
      if (data.length) yield { event, data: data.join("\n") };
      event = null;
      data = [];
      continue;
    }
    if (line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "data") data.push(value);
    else if (field === "event") event = value;
  }
  if (data.length) yield { event, data: data.join("\n") };
}
