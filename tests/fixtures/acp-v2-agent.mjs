import { createInterface } from 'node:readline';
const input = createInterface({ input: process.stdin });
const send = value => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n');
const update = (value) => send({ method: 'session/update', params: { sessionId: 'v2-session', update: value } });
let prompt;
input.on('line', line => {
  const message = JSON.parse(line);
  if (message.method === 'initialize') {
    send({ id: message.id, result: {
      protocolVersion: 2,
      info: { name: 'acp-v2-fixture', title: 'ACP v2 fixture', version: '1.0.0' },
      capabilities: { session: { prompt: {}, mcp: { stdio: {} } } },
      authMethods: [],
    } });
  } else if (message.method === 'session/new') {
    send({ id: message.id, result: { sessionId: 'v2-session', configOptions: [{ configId: 'model', category: 'model', type: 'select', options: [{ value: 'fixture-v2' }] }], availableCommands: [] } });
  } else if (message.method === 'session/set_config_option') {
    send({ id: message.id, result: { configOptions: [{ configId: 'model', category: 'model', type: 'select', options: [{ value: 'fixture-v2' }] }] } });
  } else if (message.method === 'session/resume') {
    send({ id: message.id, result: { sessionId: 'v2-session', configOptions: [], availableCommands: [] } });
    update({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' });
  } else if (message.method === 'session/prompt') {
    prompt = message.id;
    send({ id: message.id, result: { messageId: 'user-message-1' } });
    update({ sessionUpdate: 'user_message', messageId: 'user-message-1', content: [{ type: 'text', text: 'Inspect code' }] });
    update({ sessionUpdate: 'state_update', state: 'running' });
    update({ sessionUpdate: 'agent_message', messageId: 'agent-message-1', content: [{ type: 'text', text: 'v2 ready' }] });
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'v2-call-1', name: 'Read', title: 'Read fixture', kind: 'read', status: 'completed', rawInput: { path: 'README.md' }, rawOutput: { ok: true }, locations: [{ path: 'README.md', line: 1 }] });
    update({ sessionUpdate: 'plan_update', plan: { type: 'items', planId: 'plan-1', entries: [{ content: 'Inspect', status: 'completed' }] } });
    update({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' });
  } else if (message.method === 'session/cancel') {
    update({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'cancelled' });
  } else if (message.method === 'session/close') {
    send({ id: message.id, result: {} });
  } else if (message.id !== undefined && message.method) {
    send({ id: message.id, error: { code: -32601, message: 'Method not found' } });
  }
});
