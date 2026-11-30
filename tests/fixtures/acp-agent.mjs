import { createInterface } from 'node:readline';
const input = createInterface({ input: process.stdin });
const send = value => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n');
let prompt;
input.on('line', line => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: {} } });
  else if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 'session-1', models: { currentModelId: 'fixture', availableModels: [{ modelId: 'fixture', name: 'Fixture' }] } } });
  else if (m.method === 'session/set_model') send({ id: m.id, result: {} });
  else if (m.method === 'session/prompt') {
    prompt = m.id;
    const update = value => send({ method: 'session/update', params: { sessionId: 'session-1', update: value } });
    update({ sessionUpdate: 'tool_call', toolCallId: 'call-1', title: 'Delete files', kind: 'delete', status: 'pending', rawInput: { path: 'notes.txt' }, locations: [{ path: 'notes.txt', line: 3 }] });
    update({ sessionUpdate: 'plan', entries: [{ content: 'Inspect repository', status: 'completed' }, { content: 'Remove obsolete notes', status: 'pending' }] });
    update({ sessionUpdate: 'usage_update', used: 1200, size: 200000, cost: { amount: 0.002, currency: 'USD' } });
    update({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'review', description: 'Review changes' }] });
    update({ sessionUpdate: 'current_mode_update', currentModeId: 'ask' });
    update({ sessionUpdate: 'notice', severity: 'warning', title: 'Destructive action requested', description: 'A delete operation needs approval' });
    send({ id: 'permission-1', method: 'session/request_permission', params: { sessionId: 'session-1', toolCall: { title: 'Delete files' }, options: [{ optionId: 'no', kind: 'reject_once' }, { optionId: 'yes', kind: 'allow_once' }] } });
  } else if (m.id === 'permission-1') {
    if (m.result?.outcome?.optionId !== 'no') process.exit(4);
    send({ method: 'session/update', params: { sessionId: 'session-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Declined dangerous command\n' } } } });
    send({ id: prompt, result: { stopReason: 'end_turn' } });
  } else if (m.method === 'session/cancel') send({ id: prompt, result: { stopReason: 'cancelled' } });
});
