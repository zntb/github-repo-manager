type FixtureHandler = (request: Request) => Response | Promise<Response>;

export function fixtureTransport(routes: Readonly<Record<string, FixtureHandler>>): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const route = `${request.method} ${request.url}`;
    const handler = Object.hasOwn(routes, route) ? routes[route] : undefined;

    if (!handler) throw new Error("Unexpected request to the GitHub fixture transport");
    request.signal.throwIfAborted();
    return handler(request);
  };
}
