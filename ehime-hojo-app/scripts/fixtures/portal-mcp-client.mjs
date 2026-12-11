import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

export function setupStdioClient(origin, token) {
  const client = new Client({ name: 'ehime-stage-check', version: '0.1.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../serve-subsidy-mcp.mjs', import.meta.url))],
    env: { PORTAL_MCP_API_ORIGIN: origin, PORTAL_READ_API_TOKEN: token },
    stderr: 'pipe',
  });
  return { client, transport };
}
