const quickTunnelOrigin = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/;
const requestHeaders = ['accept', 'authorization', 'content-type', 'range'];

function errorResponse(status, message) {
  return Response.json({ success: false, message }, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const allowsHealth = request.method === 'GET' && url.pathname === '/api/v1/health';
    const allowsCatalog = request.method === 'GET' && url.pathname === '/api/v1/pos/sync/catalog';
    const allowsSaleSync = request.method === 'POST' && url.pathname === '/api/v1/sync/batches';
    const allowsReceiptHistory = request.method === 'GET' && url.pathname === '/api/v1/pos/sync/receipts';
    if (!allowsHealth && !allowsCatalog && !allowsSaleSync && !allowsReceiptHistory) {
      return errorResponse(404, 'POS sync route not found.');
    }

    const origin = env.POS_TUNNEL_ORIGIN;
    if (!origin || !quickTunnelOrigin.test(origin)) {
      return errorResponse(503, 'The POS tunnel is not configured.');
    }

    const headers = new Headers();
    for (const name of requestHeaders) {
      const value = request.headers.get(name);
      if (value !== null) headers.set(name, value);
    }

    try {
      const upstream = await fetch(origin + url.pathname + url.search, {
        method: request.method,
        headers,
        body: request.body,
        redirect: 'error',
        cache: 'no-store',
      });
      const response = new Response(upstream.body, upstream);
      response.headers.set('Cache-Control', 'no-store');
      return response;
    } catch {
      return errorResponse(503, 'The POS server is unreachable.');
    }
  },
};
