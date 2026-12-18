import { stdin, stdout } from "node:process";

const SUPPORTED_PROTOCOL_VERSIONS = ["2025-03-26", "2024-11-05"];

/**
 * Zero-dependency MCP stdio JSON-RPC 2.0 server supporting newline-delimited
 * JSON-RPC messages per the Model Context Protocol stdio transport specification.
 */
export function startStdioMcpServer({ name, version, tools, callTool }) {
  let buffer = "";

  function writeMessage(msg) {
    stdout.write(`${JSON.stringify(msg)}\n`);
  }

  function writeResult(id, result) {
    writeMessage({ jsonrpc: "2.0", id, result });
  }

  function writeError(id, code, message, data) {
    const error = data === undefined ? { code, message } : { code, message, data };
    writeMessage({ jsonrpc: "2.0", id: id ?? null, error });
  }

  async function handleRequest(msg) {
    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") {
      writeError(msg?.id ?? null, -32600, "Invalid JSON-RPC 2.0 request");
      return;
    }

    const { id, method, params } = msg;
    const isNotification = id === undefined || id === null;

    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      return;
    }

    if (method === "initialize") {
      const requested = params?.protocolVersion;
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
        ? requested
        : "2024-11-05";
      if (!isNotification) {
        writeResult(id, {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: { name, version },
        });
      }
      return;
    }

    if (method === "ping") {
      if (!isNotification) writeResult(id, {});
      return;
    }

    if (method === "tools/list") {
      if (!isNotification) {
        writeResult(id, {
          tools: tools.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
          })),
        });
      }
      return;
    }

    if (method === "tools/call") {
      const toolName = params?.name;
      const args = params?.arguments ?? {};
      if (typeof toolName !== "string" || !toolName) {
        if (!isNotification) writeError(id, -32602, "Missing required tool name");
        return;
      }
      try {
        const result = await callTool(toolName, args);
        if (!isNotification) {
          writeResult(id, {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
            structuredContent: result,
          });
        }
      } catch (err) {
        if (!isNotification) {
          writeResult(id, {
            isError: true,
            content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
          });
        }
      }
      return;
    }

    if (!isNotification) {
      writeError(id, -32601, `Method not found: ${String(method)}`);
    }
  }

  function processBuffer() {
    while (buffer.length > 0) {
      // Support optional Content-Length header framing as well as standard NDJSON
      if (buffer.startsWith("Content-Length:")) {
        const headerEnd = buffer.indexOf("\r\n\r\n");
        if (headerEnd === -1) return;
        const header = buffer.slice(0, headerEnd);
        const match = /Content-Length:\s*(\d+)/i.exec(header);
        if (!match) {
          buffer = buffer.slice(headerEnd + 4);
          continue;
        }
        const len = Number(match[1]);
        const bodyStart = headerEnd + 4;
        if (Buffer.byteLength(buffer.slice(bodyStart), "utf8") < len) return;
        const bodyBuf = Buffer.from(buffer.slice(bodyStart), "utf8");
        const jsonStr = bodyBuf.subarray(0, len).toString("utf8");
        buffer = bodyBuf.subarray(len).toString("utf8");
        try {
          const parsed = JSON.parse(jsonStr);
          void handleRequest(parsed);
        } catch (err) {
          writeError(null, -32700, `Parse error: ${err instanceof Error ? err.message : String(err)}`);
        }
        continue;
      }

      const newlineIdx = buffer.indexOf("\n");
      if (newlineIdx === -1) return;
      const line = buffer.slice(0, newlineIdx).trim();
      buffer = buffer.slice(newlineIdx + 1);
      if (!line) continue;
      try {
        const parsed = JSON.parse(line);
        void handleRequest(parsed);
      } catch (err) {
        writeError(null, -32700, `Parse error: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  stdin.setEncoding("utf8");
  stdin.on("data", (chunk) => {
    buffer += chunk;
    processBuffer();
  });
  stdin.on("end", () => {
    if (buffer.trim()) {
      buffer += "\n";
      processBuffer();
    }
  });
}
