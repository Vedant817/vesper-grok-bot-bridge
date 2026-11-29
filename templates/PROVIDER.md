# Provider adapter: <name>

## Protocol

- Transport: stdio / HTTP / WebSocket / other
- Framing: JSON-RPC / line-delimited JSON / stream-json / other
- Session identity:
- Resume/load support:
- Cancellation:
- Permission model:
- Question model:
- Usage/cost model:

## Adapter

Implement the `Worker` contract from `src/contracts.ts`. Keep provider-specific imports inside `src/adapters/` and `src/bridge/provider.ts`.

- Discovery/probe:
- Executable and arguments:
- Model catalog:
- Tools/skills/commands:
- Event normalization:
- Redaction and bounds:
- Error mapping:

## Tests

- [ ] initialize/start
- [ ] normal turn and completion
- [ ] malformed/unknown protocol message
- [ ] permission allow/deny
- [ ] question answer/custom answer
- [ ] cancellation and close
- [ ] resume/identity mismatch
- [ ] timeout and disconnect
- [ ] redaction and payload bounds
- [ ] contract suite reuse

## Acceptance

- Fixture result:
- Live provider/version/account:
- Authentication/quota limitations:
- Known unsupported features:

## Security

- Human-only actions:
- Approval scope checks:
- Commands/output treated as untrusted:
- No automatic fallback/model substitution/account proxying:

## Compatibility

- Protocol version:
- Upstream source and `UPSTREAM.yaml` entry:
- Update strategy:
- Breaking-change plan:
