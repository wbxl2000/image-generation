import readline from 'node:readline';

const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const PARSE_ERROR = -32700;
const METHOD_NOT_FOUND = -32601;
const INTERNAL_ERROR = -32603;
const CANCELLED = Symbol('cancelled');

class RpcError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function serveToolsOverStdio({ name, version, tools }) {
  const toolsByName = new Map(tools.map((tool) => [tool.definition.name, tool]));
  const runningCalls = new Map();

  const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on('line', (line) => {
    if (line.trim().length > 0) void receive(line);
  });
  lines.on('close', () => process.exit(0));

  async function receive(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch (error) {
      send({ id: null, error: { code: PARSE_ERROR, message: `Parse error: ${error.message}` } });
      return;
    }
    if (typeof message?.method !== 'string') return;
    if (message.id === undefined || message.id === null) {
      receiveNotification(message);
      return;
    }
    try {
      const result = await respond(message);
      if (result !== CANCELLED) send({ id: message.id, result });
    } catch (error) {
      const code = error instanceof RpcError ? error.code : INTERNAL_ERROR;
      send({ id: message.id, error: { code, message: error.message } });
    }
  }

  function receiveNotification(message) {
    if (message.method === 'notifications/cancelled') {
      runningCalls.get(message.params?.requestId)?.abort();
    }
  }

  function respond(message) {
    switch (message.method) {
      case 'initialize':
        return {
          protocolVersion: negotiateProtocolVersion(message.params?.protocolVersion),
          capabilities: { tools: {} },
          serverInfo: { name, version },
        };
      case 'ping':
        return {};
      case 'tools/list':
        return { tools: tools.map((tool) => tool.definition) };
      case 'tools/call':
        return callTool(message.id, message.params);
      default:
        throw new RpcError(METHOD_NOT_FOUND, `Method not found: ${message.method}`);
    }
  }

  async function callTool(requestId, params) {
    const tool = toolsByName.get(params?.name);
    if (tool === undefined) return errorResult(`Unknown tool: ${String(params?.name)}`);
    const controller = new AbortController();
    runningCalls.set(requestId, controller);
    try {
      const result = await tool.call(params.arguments ?? {}, { signal: controller.signal });
      return controller.signal.aborted ? CANCELLED : result;
    } catch (error) {
      if (controller.signal.aborted) return CANCELLED;
      return errorResult(error instanceof Error ? error.message : String(error));
    } finally {
      runningCalls.delete(requestId);
    }
  }
}

function negotiateProtocolVersion(requested) {
  return PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0];
}

function errorResult(text) {
  return { content: [{ type: 'text', text }], isError: true };
}

function send(message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
}
