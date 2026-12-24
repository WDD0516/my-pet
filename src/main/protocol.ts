/**
 * 自定义媒体协议 `pet-asset://`：为桌宠窗与原生聊天/设置窗提供
 * 安全的本地文件与流式 Range 媒体读取（WebM 透明动画、字体、表情包、头像、音频缓存、聊天附件）。
 * @module my-pet/main/protocol
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';

import { ASSET_SCHEME } from '../shared/constants.ts';
import type { ConfigService } from './config/service.ts';
import type { AppPaths } from './paths.ts';

const MIME_MAP: Record<string, string> = {
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.json': 'application/json',
};

/** 校验目标路径必须严格位于 rootDir 内部（防 `..` 路径穿越）。 */
export function resolveSafeChild(rootDir: string, relSegments: string[]): string | null {
  const base = resolve(rootDir);
  const decoded: string[] = [];
  for (const seg of relSegments) {
    if (!seg) continue;
    let d: string;
    try {
      d = decodeURIComponent(seg);
    } catch {
      return null;
    }
    if (d === '.' || d === '..' || d.includes('/') || d.includes('\\') || d.includes('\0')) {
      return null;
    }
    decoded.push(d);
  }
  if (decoded.length === 0) return null;
  const target = resolve(base, ...decoded);
  if (target !== base && !target.startsWith(base + sep)) return null;
  return target;
}

/** 解析 `pet-asset://` URL 到磁盘绝对路径。 */
export function resolveAssetFilePath(
  urlStr: string,
  paths: AppPaths,
  _configService?: ConfigService,
): string | null {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${ASSET_SCHEME}:`) return null;
  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split('/').filter(Boolean);

  if (host === 'builtin') {
    return resolveSafeChild(paths.builtinAssetsDir, segments);
  }
  if (host === 'user') {
    return resolveSafeChild(paths.dataRoot, segments);
  }
  if (host === 'tts') {
    if (segments.length !== 1) return null;
    return resolveSafeChild(paths.ttsCacheDir, segments);
  }
  if (host === 'pack') {
    if (segments.length < 2) return null;
    const packSeg = segments[0];
    const relSegs = segments.slice(1);
    const userPackDir = resolveSafeChild(paths.packsDir, [packSeg]);
    if (userPackDir && existsSync(userPackDir)) {
      return resolveSafeChild(userPackDir, relSegs);
    }
    const builtinPackDir = resolveSafeChild(paths.builtinPacksDir, [packSeg]);
    if (builtinPackDir && existsSync(builtinPackDir)) {
      return resolveSafeChild(builtinPackDir, relSegs);
    }
    return null;
  }
  return null;
}

/** 支持 HTTP Range（206 Partial Content）的文件流应答，保证 `<video>` 循环与跳转顺畅。 */
export function createRangeFileResponse(filePath: string, rangeHeader: string | null): Response {
  if (!existsSync(filePath)) {
    return new Response('Not Found', { status: 404 });
  }
  const stat = statSync(filePath);
  if (!stat.isFile()) {
    return new Response('Forbidden', { status: 403 });
  }
  const size = stat.size;
  const contentType = MIME_MAP[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
  const baseHeaders: Record<string, string> = {
    'content-type': contentType,
    'accept-ranges': 'bytes',
    'cache-control': 'no-cache',
  };

  if (rangeHeader && size > 0) {
    const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/i);
    if (match) {
      const start = match[1] ? Number.parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(size - 1, Number.parseInt(match[2], 10)) : size - 1;
      if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && start < size) {
        const chunkLen = end - start + 1;
        const stream = createReadStream(filePath, { start, end });
        return new Response(Readable.toWeb(stream) as ReadableStream, {
          status: 206,
          headers: {
            ...baseHeaders,
            'content-range': `bytes ${start}-${end}/${size}`,
            'content-length': String(chunkLen),
          },
        });
      }
      return new Response('Range Not Satisfiable', {
        status: 416,
        headers: { 'content-range': `bytes */${size}` },
      });
    }
  }

  const stream = createReadStream(filePath);
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers: {
      ...baseHeaders,
      'content-length': String(size),
    },
  });
}

/** 必须在 `app.whenReady()` 之前调用，赋予 `pet-asset` 流式播放与 fetch 权限。 */
export function registerAssetScheme(protocol: {
  registerSchemesAsPrivileged: (schemes: Array<{ scheme: string; privileges: Record<string, boolean> }>) => void;
}): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: ASSET_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        bypassCSP: true,
        corsEnabled: true,
      },
    },
  ]);
}

/** 在 `app.whenReady()` 后挂载 `pet-asset://` 协议处理器。 */
export function installAssetProtocol(
  protocol: { handle: (scheme: string, handler: (request: Request) => Response | Promise<Response>) => void },
  paths: AppPaths,
  configService: ConfigService,
): void {
  protocol.handle(ASSET_SCHEME, (request: Request) => {
    const filePath = resolveAssetFilePath(request.url, paths, configService);
    if (!filePath) return new Response('Not Found', { status: 404 });
    return createRangeFileResponse(filePath, request.headers.get('range'));
  });
}
