import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createRangeFileResponse, resolveAssetFilePath, resolveSafeChild } from './protocol.ts';
import { createAppPaths } from './paths.ts';
import { createConfigService } from './config/service.ts';

describe('protocol: pet-asset:// path safety and Range streaming', () => {
  it('blocks path traversal attempts in resolveSafeChild', () => {
    const base = join(tmpdir(), 'safe-base');
    assert.equal(resolveSafeChild(base, ['..', 'secret.txt']), null);
    assert.equal(resolveSafeChild(base, ['%2e%2e', 'secret.txt']), null);
    assert.equal(resolveSafeChild(base, ['sub/../../secret.txt']), null);
    assert.ok(resolveSafeChild(base, ['webm', 'idle.webm'])?.endsWith(join('webm', 'idle.webm')));
  });

  it('serves 200 full content and 206 Partial Content Range responses', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'my-pet-proto-'));
    try {
      const file = join(dir, 'sample.webm');
      writeFileSync(file, Buffer.from('0123456789abcdef'));

      const full = createRangeFileResponse(file, null);
      assert.equal(full.status, 200);
      assert.equal(full.headers.get('content-type'), 'video/webm');
      assert.equal(await full.text(), '0123456789abcdef');

      const partial = createRangeFileResponse(file, 'bytes=4-9');
      assert.equal(partial.status, 206);
      assert.equal(partial.headers.get('content-range'), 'bytes 4-9/16');
      assert.equal(partial.headers.get('content-length'), '6');
      assert.equal(await partial.text(), '456789');

      const invalid = createRangeFileResponse(file, 'bytes=100-200');
      assert.equal(invalid.status, 416);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('resolves builtin, pack, user, and tts URLs safely', () => {
    const root = mkdtempSync(join(tmpdir(), 'my-pet-proto-resolve-'));
    try {
      const appRoot = join(root, 'app');
      const userDataDir = join(root, 'user');
      mkdirSync(join(appRoot, 'assets'), { recursive: true });
      mkdirSync(join(userDataDir, 'packs', 'xiaodi', 'webm'), { recursive: true });
      writeFileSync(join(userDataDir, 'packs', 'xiaodi', 'webm', 'idle.webm'), Buffer.from('v'));

      const paths = createAppPaths({ appRoot, programRoot: appRoot, userDataDir });
      const configService = createConfigService(paths);

      assert.ok(resolveAssetFilePath('pet-asset://builtin/logo.png', paths, configService));
      assert.ok(resolveAssetFilePath('pet-asset://pack/xiaodi/webm/idle.webm', paths, configService));
      assert.equal(resolveAssetFilePath('pet-asset://pack/xiaodi/../../etc/passwd', paths, configService), null);
      assert.equal(resolveAssetFilePath('pet-asset://tts/sub/a.mp3', paths, configService), null);
      assert.ok(resolveAssetFilePath('pet-asset://tts/a.mp3', paths, configService));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
