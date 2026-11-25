// A test function standing in for the global fetch. Bun's `typeof fetch` also
// carries `fetch.preconnect`, which a plain function lacks; the stub's
// preconnect does nothing, so it never opens a connection.
export function stubFetch(
  handler: (
    input: string | URL | Request,
    init?: RequestInit
  ) => Promise<Response>
): typeof fetch {
  return Object.assign(handler, { preconnect: () => {} })
}
