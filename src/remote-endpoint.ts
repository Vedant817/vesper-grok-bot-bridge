/**
 * Explicit remote MCP resources are HTTPS `/mcp` URLs without credentials, query or fragment.
 * Discovery and transport code may use this validator; it has no Connect-specific state.
 */
export function remoteMcpEndpoint(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('Remote MCP requires an explicit HTTPS /mcp endpoint'); }
  if (url.protocol !== 'https:' || url.username || url.password || value.includes('#') || url.search || url.pathname !== '/mcp') {
    throw new Error('Remote MCP requires an explicit HTTPS /mcp endpoint without credentials, query or fragment');
  }
  return url;
}
