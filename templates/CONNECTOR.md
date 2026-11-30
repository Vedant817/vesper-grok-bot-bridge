# Connector: <name>

## Route/resource

Which route owns this connector: T3 Connect, standalone remote listener, managed local daemon or stdio proxy? What is the exact resource URL/identity?

## Authentication

- Flow:
- Credential storage/reference:
- Owner approval step:
- Expiry/refresh/revocation:
- What must never enter argv, logs or chat:

## Transport

- Protocol:
- Binding/host/origin checks:
- Redirect policy:
- Timeouts:
- TLS termination owner:

## Lifecycle

- Start:
- Health:
- Restart:
- Stop:
- Cleanup on failure:

## Tests

- [ ] malformed endpoint
- [ ] cross-origin redirect
- [ ] 401/expiry/revocation
- [ ] owner approval
- [ ] daemon restart/proxy continuity
- [ ] tunnel/listener cleanup
- [ ] credential non-disclosure

## Security boundaries

- Separate credentials from every other route:
- Loopback-only or public ingress:
- No automatic downgrade:
- No credential/account proxying:

## Compatibility

- MCP protocol version:
- SDK/provider version:
- `UPSTREAM.yaml` entry:
- Update strategy:
