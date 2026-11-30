import { describe, expect, it } from 'vitest';
import { capabilityManifest, clip, boundEvents, compactEvent, compactSession, compactSessionView, PAYLOAD_LIMITS } from '../src/payload.js';
import type { BridgeEvent, SessionSnapshot } from '../src/bridge/types.js';

function event(cursor: number, text: string): BridgeEvent {
  return { cursor, event: { type: 'output', text }, timestamp: new Date(0).toISOString() };
}

describe('host payload budgets', () => {
  it('clips text and arrays without changing identifiers', () => {
    expect(clip('abcdef', 4)).toBe('abc…');
    expect(clip(undefined, 4)).toBe('');
    const many = Array.from({ length: 100 }, (_, i) => `model-${i}`);
    expect(many.slice(0, PAYLOAD_LIMITS.catalogModelsPerProvider)).toHaveLength(40);
  });

  it('returns a cursor-correct event page and stops at the byte budget', () => {
    const events = [event(1, 'a'), event(2, 'b'), event(3, 'c'), event(4, 'd')];
    const page = boundEvents(events, 0, { maxEvents: 2, maxChars: 4000 });
    expect(page.events.map(e => e.cursor)).toEqual([1, 2]);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).toBe(2);
    expect(page.bytes).toBeLessThanOrEqual(4000);
    const next = boundEvents(events, page.nextCursor!, { maxEvents: 2, maxChars: 4000 });
    expect(next.events.map(e => e.cursor)).toEqual([3, 4]);
    expect(next.hasMore).toBe(false);
  });

  it('filters event types without rewinding the cursor', () => {
    const events: BridgeEvent[] = [
      { cursor: 1, event: { type: 'output', text: 'hello' } },
      { cursor: 2, event: { type: 'tool_call', id: 'c1', name: 'Read', status: 'completed' } },
      { cursor: 3, event: { type: 'usage', inputTokens: 10 } },
    ];
    const page = boundEvents(events, 0, { maxEvents: 10, maxChars: 4000, types: ['tool_call', 'usage'] });
    expect(page.events.map(event => event.cursor)).toEqual([2, 3]);
    expect(page.events.map(event => event.event.type)).toEqual(['tool_call', 'usage']);
  });

  it('clips one oversized event so the cursor can advance', () => {
    const page = boundEvents([event(7, 'x'.repeat(5000))], 0, { maxEvents: 1, maxChars: 1000 });
    expect(page.events).toHaveLength(1);
    expect(page.events[0].cursor).toBe(7);
    expect((page.events[0].event as { type: 'output'; text: string }).text.length).toBeLessThan(1000);
    expect(page.clippedEvents).toBe(1);
    expect(page.hasMore).toBe(false);
  });
  it.each([998, 999, 1000])('advances when the first serialized event is %i bytes including page overhead', target => {
    const first = event(7, '');
    if (first.event.type !== 'output') throw new Error('output expected');
    first.event.text = 'x'.repeat(target - Buffer.byteLength(JSON.stringify(first)));
    expect(Buffer.byteLength(JSON.stringify(first))).toBe(target);
    const page = boundEvents([first, event(8, 'next')], 0, { maxEvents: 1, maxChars: 1000 });
    expect(page.events).toHaveLength(1);
    expect(page.nextCursor).toBe(7);
    expect(page.bytes).toBeLessThanOrEqual(1000);
  });
  it('uses truncated to report lost retained history, rather than ordinary paging', () => {
    const events = [event(10, 'retained'), event(11, 'new')];
    expect(boundEvents(events, 0, { maxEvents: 1, maxChars: 1000 }).truncated).toBe(true);
    expect(boundEvents(events, 9, { maxEvents: 1, maxChars: 1000 }).truncated).toBe(false);
    expect(boundEvents(events, 10, { maxEvents: 1, maxChars: 1000 }).truncated).toBe(false);
  });

  it.each(['界', '😀', '\n', '"\\'])('advances through oversized serialized %j events within the byte budget', text => {
    const events = [event(7, text.repeat(5000)), event(8, 'next')];
    const page = boundEvents(events, 0, { maxEvents: 1, maxChars: 1000 });
    expect(page.events).toHaveLength(1);
    expect(page.events[0].cursor).toBe(7);
    expect(page.nextCursor).toBe(7);
    expect(Buffer.byteLength(JSON.stringify(page.events))).toBeLessThanOrEqual(1000);
    const next = boundEvents(events, page.nextCursor!, { maxEvents: 1, maxChars: 1000 });
    expect(next.events[0].cursor).toBe(8);
  });

  it('clips an oversized structured event instead of returning an empty page', () => {
    const permission: BridgeEvent = { cursor: 9, event: { type: 'permission', id: 'p', request: { command: 'x'.repeat(4000), description: 'y'.repeat(4000) } } };
    const page = boundEvents([permission], 0, { maxEvents: 1, maxChars: 1000 });
    expect(page.events).toHaveLength(1);
    expect(page.events[0].cursor).toBe(9);
    expect(page.events[0].event).toMatchObject({ type: 'output', text: expect.stringContaining('permission event clipped') });
    expect(page.bytes).toBeLessThanOrEqual(1200);
    expect(page.clippedEvents).toBe(1);
  });

  it('clips tool arguments without losing the event type', () => {
    const call: BridgeEvent = { cursor: 10, event: { type: 'tool_call', id: 'call-10', name: 'Read', status: 'completed', args: 'x'.repeat(4000), result: 'y'.repeat(4000) } };
    const page = boundEvents([call], 0, { maxEvents: 1, maxChars: 1000 });
    expect(page.events).toHaveLength(1);
    expect(page.events[0].event).toMatchObject({ type: 'tool_call', id: 'call-10', name: 'Read', status: 'completed' });
    expect(page.bytes).toBeLessThanOrEqual(1000);
    expect(page.clippedEvents).toBe(1);
  });

  it('caps the capability manifest and reports the T3 route explicitly', () => {
    const compact = capabilityManifest({ t3: false, router: true });
    expect(compact.contract).toBe('grok-agent-bridge/1');
    expect(compact.routes.bridge.limits?.readChars).toBe(PAYLOAD_LIMITS.readChars);
    expect(compact.routes.t3).toMatchObject({ available: false, tools: [] });
    expect(compact.routes.bridge.tools).toContain('agent_dispatch');
    expect(compact.events).toContain('tool_call');
    expect(compact.events).toContain('usage');
    expect(compact.profile).toBe('grok-agent-bridge/2');
    expect(compact.transport.compactEvents).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(compact))).toBeLessThanOrEqual(PAYLOAD_LIMITS.capabilitiesChars);
    expect(capabilityManifest({ t3: true, router: false }).routes.t3.tools).toEqual(['agent_t3_projects', 'agent_t3_spawn']);
  });

  it('summarizes a session without events or task text', () => {
    const snapshot = {
      id: 's', provider: 'p', model: 'm', directory: '/repo', worktree: '/wt', cwd: '/wt',
      status: 'running', turns: 1, task: 'private task', requestId: 'r', fingerprint: 'f',
      cursor: 4, events: [event(1, 'private output')], pending: [], error: 'x'.repeat(600),
      nativeId: 'native', createdAt: 'a', updatedAt: 'b', lastActivityAt: 'c',
    } satisfies SessionSnapshot;
    const compact = compactSession(snapshot);
    expect(compact).not.toHaveProperty('events');
    expect(compact).not.toHaveProperty('task');
    expect(compact.pending).toBe(0);
    expect(compact.error!.length).toBeLessThanOrEqual(500);
    expect(JSON.stringify(compact)).not.toContain('private');
  });

  it('builds a transport view and strips bulky tool payloads', () => {
    const snapshot = {
      id: 's', provider: 'p', model: 'm', directory: '/repo', worktree: '/wt', cwd: '/wt',
      status: 'awaiting_input', turns: 1, task: 'private task', requestId: 'r', fingerprint: 'f',
      cursor: 4, events: [], pending: [], nativeId: 'native', createdAt: 'a', updatedAt: 'b',
    } satisfies SessionSnapshot;
    const view = compactSessionView(snapshot);
    expect(view).not.toHaveProperty('task');
    expect(view).not.toHaveProperty('worktree');
    expect(view).toMatchObject({ id: 's', status: 'awaiting_input', pending: [] });
    const compact = compactEvent({ type: 'tool_call', id: 'c1', name: 'Read', status: 'completed', args: '{"secret":"x"}', result: 'private output', locations: [{ path: '/repo/a.ts' }] });
    expect(compact).toMatchObject({ type: 'tool_call', id: 'c1', locations: [{ path: '/repo/a.ts' }] });
    expect(compact).not.toHaveProperty('args');
    expect(compact).not.toHaveProperty('result');
  });

  it('demonstrates a material transport payload reduction', () => {
    const snapshot = {
      id: 's', provider: 'p', model: 'm', directory: '/repo', worktree: '/wt', cwd: '/wt',
      status: 'running', turns: 2, task: 'task '.repeat(100), requestId: 'request-id', fingerprint: 'f'.repeat(64),
      cursor: 2, pending: [], nativeId: 'native',
      events: [
        { cursor: 1, event: { type: 'tool_call', id: 'c1', name: 'Read', status: 'completed', args: 'a'.repeat(2000), result: 'r'.repeat(4000), locations: [{ path: '/repo/a.ts', line: 1 }] } },
        { cursor: 2, event: { type: 'output', text: 'output '.repeat(100) } },
      ],
    } satisfies SessionSnapshot;
    const full = JSON.stringify(snapshot);
    const compact = JSON.stringify({
      ...compactSessionView(snapshot),
      events: snapshot.events.map(event => ({ ...event, event: compactEvent(event.event) })),
    });
    expect(Buffer.byteLength(compact)).toBeLessThan(Buffer.byteLength(full) * 0.6);
  });
});
