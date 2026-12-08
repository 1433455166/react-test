// 视频相关代理中间件：vproxy（通用地址代理，用于直播/解析接口的 m3u8 地址重写）。
// 仅供 craco dev server 使用（Node 环境），不会被打包进前端产物。
// 逻辑从 us-vue/server/index.js 原样迁移，去掉了仅移动端使用的 local-video 处理。
import http from 'node:http';
import https from 'node:https';

// ===== 视频代理 =====
// 浏览器播放 m3u8/直播源/解析接口时，绕过跨域与混合内容限制。
const MAX_REDIRECTS = 5;

function videoProxyUrl(u, baseUrl) {
  let abs;
  try {
    abs = new URL(u, baseUrl).toString();
  } catch {
    return u;
  }
  return '/vproxy?u=' + encodeURIComponent(abs);
}

function rewriteM3u8(body, baseUrl) {
  return body.split(/\r?\n/).map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.startsWith('#')) {
      if (/#EXT-X-KEY:/i.test(trimmed) || /#EXT-X-MEDIA:/i.test(trimmed) || /#EXT-X-MAP:/i.test(trimmed)) {
        return line.replace(/URI="([^"]+)"/gi, (m, uri) => 'URI="' + videoProxyUrl(uri, baseUrl) + '"');
      }
      return line;
    }
    return videoProxyUrl(trimmed, baseUrl);
  }).join('\n');
}

function requestOnce(target, req, res, redirectCount) {
  if (redirectCount > MAX_REDIRECTS) {
    res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('重定向次数过多');
    return;
  }

  const client = target.protocol === 'https:' ? https : http;
  const headers = { ...req.headers };
  for (const key of Object.keys(headers)) {
    if (key.startsWith(':') || ['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'host', 'accept-encoding'].includes(key)) {
      delete headers[key];
    }
  }
  headers.host = target.host;
  headers.referer = target.origin + '/';

  const proxyReq = client.request(target, { method: req.method, headers }, (proxyRes) => {
    const status = proxyRes.statusCode || 200;
    const location = proxyRes.headers['location'];
    const contentType = String(proxyRes.headers['content-type'] || '');
    const isM3u8 = /mpegurl/i.test(contentType) || /\.m3u8($|\?)/i.test(target.pathname);

    if (status >= 300 && status < 400 && location) {
      proxyRes.resume();
      let next;
      try {
        next = new URL(location, target);
      } catch {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('重定向地址无效');
        return;
      }
      if (next.protocol !== 'http:' && next.protocol !== 'https:') {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('重定向目标仅支持 http/https');
        return;
      }
      requestOnce(next, req, res, redirectCount + 1);
      return;
    }

    if (isM3u8) {
      const chunks = [];
      proxyRes.on('data', (c) => chunks.push(c));
      proxyRes.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf-8');
        const outHeaders = { ...proxyRes.headers };
        delete outHeaders['transfer-encoding'];
        delete outHeaders['content-length'];
        delete outHeaders['content-encoding'];
        outHeaders['content-type'] = 'application/vnd.apple.mpegurl';
        res.writeHead(status, outHeaders);
        res.end(rewriteM3u8(body, target));
      });
    } else {
      const outHeaders = { ...proxyRes.headers };
      delete outHeaders['transfer-encoding'];
      delete outHeaders['connection'];
      delete outHeaders['keep-alive'];
      // 206 分段响应保留 Content-Length，保证浏览器拖动进度条 / seek 正常
      if (status !== 206) {
        delete outHeaders['content-length'];
      }
      res.writeHead(status, outHeaders);
      proxyRes.pipe(res);
    }
  });

  proxyReq.on('error', (err) => {
    res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('代理请求失败：' + (err.message || err.code || ''));
  });

  proxyReq.end();
}

function videoProxyHandler(req, res) {
  const parsed = new URL(req.url || '/', 'http://localhost');
  const rawTarget = parsed.searchParams.get('u');
  if (!rawTarget) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('缺少 u 参数');
    return;
  }

  let target;
  try {
    target = new URL(rawTarget);
  } catch {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('无效的目标地址');
    return;
  }

  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('仅支持 http/https');
    return;
  }

  requestOnce(target, req, res, 0);
}

// ===== 路由分发（作为 Express 中间件挂载到 dev server） =====
export function videoMiddleware(req, res, next) {
  const url = new URL(req.originalUrl || req.url || '/', 'http://localhost');
  const pathname = url.pathname;

  if (pathname === '/vproxy' || pathname.startsWith('/vproxy/')) {
    videoProxyHandler(req, res);
    return;
  }

  next();
}