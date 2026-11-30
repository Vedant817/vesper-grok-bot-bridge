import { Rpc, type Wire } from '../rpc.js';
import { Redactor } from '../safety.js';

/** Handshake evidence only: initialization neither logs in nor creates a session. */
export interface AcpDiscovery {
  protocolVersion: 1 | 2;
  agentInfo?: { name: string; title?: string; version?: string };
  capabilities: { loadSession: boolean; resume?: boolean };
  authMethods: { id: string; name?: string }[];
  authentication: 'not_checked';
}

const redactor = new Redactor();
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= 200 ? redactor.redact(value) : undefined;
}

/** Bounded, initialize-only ACP v1 probe. Always releases the owned transport. */
export async function probeAcp(connect: () => Wire, timeoutMs = 30000, version: 1 | 2 = 1): Promise<AcpDiscovery> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) throw new Error('Invalid ACP discovery timeout');
  const rpc = new Rpc(connect(), timeoutMs);
  rpc.onRequest = message => rpc.reject(message.id!, 'Discovery does not serve agent requests');
  try {
    const init = await rpc.request('initialize', version === 2
      ? { protocolVersion: 2, info: { name: 'grok-agent-bridge-discovery', version: '0.1.0' }, capabilities: {} }
      : { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'grok-agent-bridge-discovery', version: '0.1.0' } });
    if (init?.protocolVersion !== version) throw new Error('Unsupported ACP protocol version');
    const methods = init.authMethods;
    if (methods !== undefined && (!Array.isArray(methods) || methods.length > 32 || methods.some((method: any) => !text(method?.methodId ?? method?.id)))) throw new Error('Invalid ACP authentication metadata');
    const agentInfo = version === 2 ? init.info : init.agentInfo;
    const session = version === 2 ? init.capabilities?.session : init.agentCapabilities;
    const agentName = text(agentInfo?.name);
    return {
      protocolVersion: version,
      ...(agentName ? { agentInfo: { name: agentName, ...(text(agentInfo?.title) ? { title: text(agentInfo.title) } : {}), ...(text(agentInfo?.version) ? { version: text(agentInfo.version) } : {}) } } : {}),
      capabilities: { loadSession: version === 1 ? init.agentCapabilities?.loadSession === true : Boolean(session), ...(version === 2 ? { resume: Boolean(session) } : {}) },
      authMethods: (methods ?? []).map((method: any) => ({ id: text(method.methodId ?? method.id)!, ...(text(method.name) ? { name: text(method.name) } : {}) })),
      authentication: 'not_checked'
    };
  } finally { rpc.close(); }
}
