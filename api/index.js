// Vercel serverless entry — repo root is the Vercel Root Directory.
// All /api/* requests rewrite here (see vercel.json). The Hono app lives in
// online/api/src/ (ESM). Vercel compiles this entry to CommonJS, so load the
// ESM app with dynamic import() and adapt fetch -> (req,res) handler style.
let cachedHandler = null;

async function loadHandler() {
  if (!cachedHandler) {
    const mod = await import('../online/api/src/app.js');
    const app = mod.app || mod.default;
    cachedHandler = async (req, res) => {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const headers = {};
      for (const [k, v] of Object.entries(req.headers || {})) {
        if (Array.isArray(v)) headers[k] = v.join(', ');
        else if (v != null) headers[k] = String(v);
      }
      const method = (req.method || 'GET').toUpperCase();
      let body;
      if (!['GET', 'HEAD'].includes(method)) {
        body = await new Promise((resolve) => {
          const chunks = [];
          req.on('data', (c) => chunks.push(c));
          req.on('end', () => resolve(Buffer.concat(chunks)));
          req.on('error', () => resolve(Buffer.concat(chunks)));
        });
        if (body && body.length === 0) body = undefined;
      }
      const request = new Request(url.toString(), { method, headers, body });
      const response = await app.fetch(request);
      res.statusCode = response.status;
      response.headers.forEach((value, key) => res.setHeader(key, value));
      const text = await response.text();
      res.end(text);
    };
  }
  return cachedHandler;
}

export default async function handler(req, res) {
  const h = await loadHandler();
  return h(req, res);
}
