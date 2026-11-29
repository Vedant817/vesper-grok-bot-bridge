import { remoteMcpEndpoint } from '../remote-endpoint.js';

/** Remote Connect endpoints are explicit resources, never local discovery guesses. */
export const connectEndpoint = remoteMcpEndpoint;

/** Discovery, registration, token exchange and transport cannot leave the approved origin. */
export function sameOriginFetch(endpoint: URL, signal?: AbortSignal): typeof fetch {
  return async (input, init) => {
    const value = input instanceof Request ? input.url : String(input);
    const url = new URL(value);
    if (url.origin !== endpoint.origin || url.protocol !== 'https:' || url.username || url.password || value.includes('#')) {
      throw new Error('Connect refused an endpoint outside the approved HTTPS origin');
    }
    try {
      return await fetch(input, { ...init, redirect: 'error', signal: AbortSignal.any([
        AbortSignal.timeout(15000), ...(signal ? [signal] : []), ...(init?.signal ? [init.signal] : [])
      ]) });
    } catch { throw new Error('Connect HTTPS request failed (redirects are refused)'); }
  };
}

export class ConnectReauthorizationRequired extends Error {
  constructor() { super('T3 Connect approval expired or was rejected; run Connect enrollment again'); this.name = 'ConnectReauthorizationRequired'; }
}
