#!/usr/bin/env node
// Entry point: stdio MCP server for background Safari automation.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./src/server.mjs";

if (process.platform !== "darwin") {
  console.error("safari-mcp works only on macOS");
  process.exit(1);
}

const { server, safari } = createServer();
const shutdown = () => { safari.close(); process.exit(0); };
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.stdin.on("close", shutdown);
await server.connect(new StdioServerTransport());
