import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns/promises';
import net from 'node:net';
import { URL } from 'node:url';

const DEFAULT_PORT = 8080;
const MAX_RESPONSE_BYTES = Number(process.env.PROXY_MAX_RESPONSE_BYTES ?? 10 * 1024 * 1024);
const REQUEST_TIMEOUT_MS = Number(process.env.PROXY_REQUEST_TIMEOUT_MS ?? 15000);
const ALLOW_PRIVATE_NETWORKS = process.env.PROXY_ALLOW_PRIVATE === '1';
const SERVER_NAME = 'utopia-like-proxy';

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-encoding',
  'content-length'
]);

export function createServer() {
  return http.createServer(async (request, response) => {
    try {
      const requestUrl = new URL(request.url ?? '/', getOrigin(request));

      if (request.method === 'GET' && requestUrl.pathname === '/') {
        sendHome(response);
        return;
      }

      if ((request.method === 'GET' || request.method === 'HEAD') && requestUrl.pathname === '/proxy') {
        await handleProxy(request, response, requestUrl);
        return;
      }

      sendText(response, 404, 'Not found');
    } catch (error) {
      sendText(response, 500, `Proxy error: ${error.message}`);
    }
  });
}

async function handleProxy(clientRequest, clientResponse, requestUrl) {
  const targetInput = requestUrl.searchParams.get('url');

  if (!targetInput) {
    sendText(clientResponse, 400, 'Missing required query parameter: url');
    return;
  }

  const targetUrl = parseTargetUrl(targetInput);
  await assertSafeTarget(targetUrl);

  const upstream = await fetchUpstream(targetUrl, clientRequest.method ?? 'GET');
  const responseHeaders = filterResponseHeaders(upstream.headers);

  if (upstream.statusCode >= 300 && upstream.statusCode < 400 && upstream.headers.location) {
    responseHeaders.location = proxiedUrl(new URL(upstream.headers.location, targetUrl));
  }

  const contentType = upstream.headers['content-type'] ?? '';
  const isHtml = /text\/html|application\/xhtml\+xml/i.test(contentType);

  if (!isHtml || clientRequest.method === 'HEAD') {
    clientResponse.writeHead(upstream.statusCode, responseHeaders);
    upstream.body.pipe(clientResponse);
    return;
  }

  const body = await readLimited(upstream.body, MAX_RESPONSE_BYTES);
  const rewritten = rewriteHtml(body.toString('utf8'), targetUrl);
  clientResponse.writeHead(upstream.statusCode, {
    ...responseHeaders,
    'content-type': contentType || 'text/html; charset=utf-8',
    'content-length': Buffer.byteLength(rewritten)
  });
  clientResponse.end(rewritten);
}

export function parseTargetUrl(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error('The url parameter must be an absolute http:// or https:// URL.');
  }

  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Only http:// and https:// URLs are supported.');
  }

  if (url.username || url.password) {
    throw new Error('Credentials in URLs are not accepted.');
  }

  return url;
}

export async function assertSafeTarget(targetUrl) {
  if (ALLOW_PRIVATE_NETWORKS) {
    return;
  }

  const addresses = await dns.lookup(targetUrl.hostname, { all: true, verbatim: true });
  if (addresses.length === 0) {
    throw new Error('Target hostname did not resolve.');
  }

  const blocked = addresses.find(({ address }) => isPrivateAddress(address));
  if (blocked) {
    throw new Error(`Refusing to proxy private or local address: ${blocked.address}`);
  }
}

export function isPrivateAddress(address) {
  if (net.isIPv4(address)) {
    const parts = address.split('.').map(Number);
    const [a, b] = parts;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    );
  }

  if (net.isIPv6(address)) {
    const normalized = address.toLowerCase();
    return (
      normalized === '::1' ||
      normalized === '::' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80:') ||
      normalized.startsWith('ff')
    );
  }

  return true;
}

function fetchUpstream(targetUrl, method) {
  const transport = targetUrl.protocol === 'https:' ? https : http;

  return new Promise((resolve, reject) => {
    const upstreamRequest = transport.request(targetUrl, {
      method,
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        'user-agent': `${SERVER_NAME}/0.1`,
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
      }
    }, (upstreamResponse) => {
      resolve({
        statusCode: upstreamResponse.statusCode ?? 502,
        headers: upstreamResponse.headers,
        body: upstreamResponse
      });
    });

    upstreamRequest.on('timeout', () => upstreamRequest.destroy(new Error('Upstream request timed out.')));
    upstreamRequest.on('error', reject);
    upstreamRequest.end();
  });
}

function filterResponseHeaders(headers) {
  const filtered = {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer'
  };

  for (const [name, value] of Object.entries(headers)) {
    const lowerName = name.toLowerCase();
    if (!HOP_BY_HOP_HEADERS.has(lowerName) && value !== undefined) {
      filtered[lowerName] = Array.isArray(value) ? value.join(', ') : String(value);
    }
  }

  return filtered;
}

export function rewriteHtml(html, baseUrl) {
  return html.replace(
    /\b(href|src|action)=(["'])(?!#|mailto:|tel:|javascript:|data:)(.*?)\2/gi,
    (_match, attribute, quote, rawValue) => {
      try {
        const absoluteUrl = new URL(rawValue, baseUrl);
        if (!['http:', 'https:'].includes(absoluteUrl.protocol)) {
          return `${attribute}=${quote}${rawValue}${quote}`;
        }
        return `${attribute}=${quote}${proxiedUrl(absoluteUrl)}${quote}`;
      } catch {
        return `${attribute}=${quote}${rawValue}${quote}`;
      }
    }
  );
}

function proxiedUrl(targetUrl) {
  return `/proxy?url=${encodeURIComponent(targetUrl.href)}`;
}

function readLimited(stream, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;

    stream.on('data', (chunk) => {
      total += chunk.length;
      if (total > limit) {
        stream.destroy(new Error(`Upstream response exceeded ${limit} bytes.`));
        return;
      }
      chunks.push(chunk);
    });
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

function sendHome(response) {
  const html = `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Utopia-like Proxy</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, system-ui, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: radial-gradient(circle at top, #334155, #020617 62%); color: #e2e8f0; }
    main { width: min(720px, calc(100vw - 32px)); padding: 40px; border: 1px solid #475569; border-radius: 28px; background: rgba(15, 23, 42, 0.84); box-shadow: 0 24px 80px rgba(0,0,0,.45); }
    h1 { margin: 0 0 12px; font-size: clamp(2rem, 8vw, 4.5rem); letter-spacing: -.06em; }
    p { color: #cbd5e1; line-height: 1.7; }
    form { display: flex; gap: 12px; margin-top: 28px; }
    input { flex: 1; min-width: 0; border: 1px solid #64748b; border-radius: 999px; padding: 16px 20px; background: #0f172a; color: #f8fafc; font-size: 1rem; }
    button { border: 0; border-radius: 999px; padding: 0 24px; background: linear-gradient(135deg, #38bdf8, #a78bfa); color: #020617; font-weight: 800; cursor: pointer; }
    code { color: #93c5fd; }
  </style>
</head>
<body>
  <main>
    <h1>Proxy</h1>
    <p>Utopia風のシンプルなWebプロキシです。URLを入力すると、このサーバーがページを取得し、HTML内のリンクを <code>/proxy?url=...</code> に書き換えます。</p>
    <form action="/proxy" method="get">
      <input name="url" type="url" placeholder="https://example.com" required autofocus>
      <button type="submit">Open</button>
    </form>
  </main>
</body>
</html>`;
  response.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': Buffer.byteLength(html)
  });
  response.end(html);
}

function sendText(response, statusCode, message) {
  response.writeHead(statusCode, { 'content-type': 'text/plain; charset=utf-8' });
  response.end(message);
}

function getOrigin(request) {
  const host = request.headers.host ?? `localhost:${DEFAULT_PORT}`;
  return `http://${host}`;
}


if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? DEFAULT_PORT);
  createServer().listen(port, () => {
    console.log(`Proxy server listening at http://localhost:${port}`);
  });
}
