/**
 * Thin stdio-to-HTTP MCP bridge for local CLI agents (Hermes Agent, Claude Desktop, Cursor, OpenCode).
 *
 * Forwards line-delimited JSON-RPC 2.0 messages from stdin to Pantry's Streamable HTTP MCP endpoint
 * (`/api/v1/mcp`) so Docker and bare-metal deployments share a single SQLite writer and unified PAT auth.
 *
 * Environment variables:
 *   PANTRY_API_URL   - Defaults to http://localhost:8000/api/v1/mcp
 *   PANTRY_API_TOKEN - Required Personal Access Token (pnt_...) created in Pantry UI
 */

const apiUrl = (Deno.env.get('PANTRY_API_URL') || 'http://localhost:8000/api/v1/mcp').trim();
const apiToken = (Deno.env.get('PANTRY_API_TOKEN') || '').trim();

const encoder = new TextEncoder();

function writeAllSync(bytes: Uint8Array): void {
  let offset = 0;
  while (offset < bytes.length) {
    offset += Deno.stdout.writeSync(bytes.subarray(offset));
  }
}

function writeLine(payload: unknown): void {
  writeAllSync(encoder.encode(JSON.stringify(payload) + '\n'));
}

async function forwardLine(line: string): Promise<void> {
  const trimmed = line.trim();
  if (!trimmed) return;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    writeLine({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error: invalid JSON on stdin.' },
    });
    return;
  }

  if (!apiToken) {
    const id = (parsed && typeof parsed === 'object' && 'id' in parsed)
      ? (parsed as { id?: string | number | null }).id ?? null
      : null;
    writeLine({
      jsonrpc: '2.0',
      id,
      error: {
        code: -32001,
        message: 'PANTRY_API_TOKEN environment variable is not set.',
      },
    });
    return;
  }

  const isNotification = Boolean(
    parsed && typeof parsed === 'object' && !Array.isArray(parsed) && !('id' in parsed),
  );

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);
  try {
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Authorization': `Bearer ${apiToken}`,
      },
      body: JSON.stringify(parsed),
      signal: controller.signal,
    });

    if (response.status === 202 || response.status === 204) {
      return;
    }

    const text = await response.text();
    if (!response.ok) {
      if (isNotification) return;
      const id = (parsed && typeof parsed === 'object' && 'id' in parsed)
        ? (parsed as { id?: string | number | null }).id ?? null
        : null;
      writeLine({
        jsonrpc: '2.0',
        id,
        error: {
          code: -32000,
          message: `Pantry MCP HTTP error (${response.status}): ${text.slice(0, 300)}`,
        },
      });
      return;
    }

    if (text.trim()) {
      writeAllSync(encoder.encode(text.trim() + '\n'));
    }
  } catch (err: unknown) {
    if (isNotification) return;
    const id = (parsed && typeof parsed === 'object' && 'id' in parsed)
      ? (parsed as { id?: string | number | null }).id ?? null
      : null;
    writeLine({
      jsonrpc: '2.0',
      id,
      error: {
        code: -32000,
        message: `Failed to reach Pantry MCP endpoint (${apiUrl}): ${
          err instanceof Error ? err.message : String(err)
        }`,
      },
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function main(): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = '';

  for await (const chunk of Deno.stdin.readable) {
    buffer += decoder.decode(chunk, { stream: true });
    let newlineIndex = buffer.indexOf('\n');
    while (newlineIndex !== -1) {
      const line = buffer.slice(0, newlineIndex);
      buffer = buffer.slice(newlineIndex + 1);
      await forwardLine(line);
      newlineIndex = buffer.indexOf('\n');
    }
  }

  if (buffer.trim()) {
    await forwardLine(buffer);
  }
}

if (import.meta.main) {
  await main();
}
