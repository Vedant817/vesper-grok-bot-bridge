import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { AcpWorker } from '../src/adapters/acp.js';
import { probeAcp } from '../src/bridge/acp-discovery.js';
import { StdioWire } from '../src/rpc.js';

const deadline = () => AbortSignal.timeout(3000);
const connect = async (cwd: string, fixture: string) => new StdioWire(process.execPath, [resolve(fixture)], cwd);

describe('ACP v2 preview adapter', () => {
  it('maps prompt acknowledgement, state updates, upserts and plan updates', async () => {
    const worker = new AcpWorker(cwd => connect(cwd, 'tests/fixtures/acp-v2-agent.mjs'), { version: 2 });
    try {
      await worker.start(process.cwd(), 'Inspect code');
      expect(worker.nativeSessionId).toBe('v2-session');
      const events = [];
      for (let index = 0; index < 10; index++) {
        const event = await worker.next(deadline());
        events.push(event);
        if (event.type === 'completed' || event.type === 'failed') break;
      }
      expect(events.map(event => event.type)).toEqual(['output', 'tool_call', 'plan', 'completed']);
      expect(events[0]).toMatchObject({ type: 'output', text: 'v2 ready' });
      expect(events[1]).toMatchObject({ type: 'tool_call', id: 'v2-call-1', name: 'Read fixture', status: 'completed', locations: [{ path: 'README.md', line: 1 }] });
      expect(events[2]).toMatchObject({ type: 'plan', entries: [{ content: 'Inspect', status: 'completed' }] });
    } finally { await worker.close(); }
  });

  it('refuses to silently downgrade an explicit v2 request', async () => {
    const worker = new AcpWorker(cwd => connect(cwd, 'tests/fixtures/acp-agent.mjs'), { version: 2 });
    try {
      await expect(worker.start(process.cwd(), 'Inspect code')).rejects.toThrow('ACP v2 requested');
    } finally { await worker.close(); }
  });

  it('probes v2 capabilities and info without creating a session', async () => {
    const discovery = await probeAcp(
      () => new StdioWire(process.execPath, [resolve('tests/fixtures/acp-v2-agent.mjs')], process.cwd()),
      30000,
      2,
    );
    expect(discovery).toMatchObject({
      protocolVersion: 2,
      agentInfo: { name: 'acp-v2-fixture', title: 'ACP v2 fixture' },
      capabilities: { loadSession: true, resume: true },
      authentication: 'not_checked',
    });
  });
});
