import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/cli/mcp';

describe('MCP server', () => {
  it('offers the tester as tools any AI tool can call', async () => {
    const [a, b] = InMemoryTransport.createLinkedPair();
    const server = createServer();
    await server.connect(a);
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(b);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(['detect_api', 'create_test', 'run_test', 'read_report', 'resident_ideas', 'list_town_profiles', 'guide']);
    const profiles = await client.callTool({ name: 'list_town_profiles', arguments: {} });
    expect((profiles.content as { text: string }[])[0].text).toContain('generic:');
    const found = await client.callTool({ name: 'detect_api', arguments: { app_dir: 'examples/sample-shop' } });
    expect((found.content as { text: string }[])[0].text).toContain('Sign-up: POST /api/signup');
    await client.close();
  });
});
