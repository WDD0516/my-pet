import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { stripJsonComments } from './jsonc-strip.ts';
import { createConfigService } from './service.ts';
import { createAppPaths } from '../paths.ts';
import { resolvePetVisible } from '../../shared/config.ts';

describe('config: JSONC parsing, migration, and ConfigService', () => {
  it('strips line comments, block comments, and trailing commas without touching URLs', () => {
    const src = `{
      // line comment
      "url": "https://example.com/api", /* block */
      "arr": [1, 2,],
    }`;
    const parsed = JSON.parse(stripJsonComments(src)) as { url: string; arr: number[] };
    assert.equal(parsed.url, 'https://example.com/api');
    assert.deepEqual(parsed.arr, [1, 2]);
  });

  it('migrates legacy display four-state values to boolean visible', () => {
    assert.equal(resolvePetVisible({ display: 'desktop' }), true);
    assert.equal(resolvePetVisible({ display: 'both' }), true);
    assert.equal(resolvePetVisible({ display: 'web' }), false);
    assert.equal(resolvePetVisible({ display: 'none' }), false);
    assert.equal(resolvePetVisible({ visible: false, display: 'desktop' }), false);
  });

  it('loads empty pets by default, creates pet for installed pack, and toggles visibility', () => {
    const root = mkdtempSync(join(tmpdir(), 'my-pet-cfg-'));
    try {
      const appRoot = join(root, 'app');
      const userDataDir = join(root, 'user');
      mkdirSync(join(appRoot, 'assets'), { recursive: true });
      mkdirSync(join(userDataDir, 'packs', 'demo', 'webm'), { recursive: true });
      writeFileSync(join(userDataDir, 'packs', 'demo', 'webm', 'idle.webm'), Buffer.from('v'));
      writeFileSync(
        join(userDataDir, 'packs', 'demo', 'pack.json'),
        JSON.stringify({
          id: 'demo',
          name: '演示宠',
          defaultSize: 300,
          defaultCorner: 'bottom-left',
          animations: { idle: ['idle'] },
        }),
        'utf8',
      );

      const paths = createAppPaths({ appRoot, programRoot: appRoot, userDataDir });
      const svc = createConfigService(paths);

      assert.deepEqual(svc.getVisiblePets(), []);
      const packs = svc.getPacks();
      assert.equal(packs.length, 1);

      const { pet } = svc.createPetForPack(packs[0]!, '小迪');
      assert.equal(pet.visible, true);
      assert.equal(pet.size, 300);
      assert.equal(pet.corner, 'bottom-left');
      assert.equal(svc.getVisiblePets().length, 1);

      svc.setPetVisible(pet.id, false);
      assert.equal(svc.getVisiblePets().length, 0);
      assert.equal(svc.getResolvedPets().length, 1);

      svc.setPetVisible(pet.id, true);
      svc.saveConfig({ voiceEnabled: true, chatMemoryRounds: 20 });
      assert.equal(svc.getConfig().voiceEnabled, true);
      assert.equal(svc.getConfig().chatMemoryRounds, 20);
      assert.equal(svc.getVisiblePets().length, 1);
      assert.equal(svc.getResolvedPets()[0]?.id, pet.id);

      svc.saveConfig({ pets: [] });
      assert.deepEqual(svc.getConfig().pets, []);
      assert.deepEqual(svc.getVisiblePets(), []);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
