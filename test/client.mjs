// Tiny MCP client used by e2e tests and for manual poking: node test/client.mjs <tool> '<json args>'
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";

export async function connect(env = {}) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../server.mjs", import.meta.url))],
    env: { ...process.env, ...env },
    stderr: "inherit",
  });
  const client = new Client({ name: "safari-mcp-test", version: "0.0.0" });
  await client.connect(transport);
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name: name.startsWith("safari_") ? name : "safari_" + name, arguments: args });
    const txt = r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
    return { ...r, text: txt };
  };
  return { client, call, close: () => client.close() };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const c = await connect();
  const steps = process.argv.slice(2);
  for (let i = 0; i < steps.length; i += 2) {
    const t0 = Date.now();
    const r = await c.call(steps[i], JSON.parse(steps[i + 1] || "{}"));
    console.log(`--- ${steps[i]} (${Date.now() - t0} ms)${r.isError ? " ERROR" : ""}\n${r.text}${r.content.some((x) => x.type === "image") ? "\n[image]" : ""}`);
  }
  await c.close();
}
