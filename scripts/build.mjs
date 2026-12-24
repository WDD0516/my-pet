#!/usr/bin/env node
/**
 * 构建脚本：运行 tsdown 打包主进程、预加载与渲染端，并复制静态 HTML 入口到 dist/。
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

execFileSync(npx, ['tsdown'], { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });

const copies = [
  ['src/renderer/pet/index.html', 'dist/renderer/pet/index.html'],
  ['src/renderer/app/index.html', 'dist/renderer/app/index.html'],
];

for (const [srcRel, dstRel] of copies) {
  const dst = join(ROOT, dstRel);
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(join(ROOT, srcRel), dst);
}

console.log('[build] ✓ dist/ ready');
