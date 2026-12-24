import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  importPackFromDirectory,
  listInstalledPacks,
  previewPackFromDirectory,
  removeUserPack,
  sanitizePackId,
} from './index.ts';

function writeStandardPack(dir: string, manifest: Record<string, unknown>, webms: string[], memes: string[] = []): void {
  mkdirSync(join(dir, 'webm'), { recursive: true });
  writeFileSync(join(dir, 'pack.json'), JSON.stringify(manifest, null, 2), 'utf8');
  for (const name of webms) {
    writeFileSync(join(dir, 'webm', `${name}.webm`), Buffer.from(`webm-${name}`));
  }
  if (memes.length > 0) {
    mkdirSync(join(dir, 'memes'), { recursive: true });
    for (const file of memes) {
      writeFileSync(join(dir, 'memes', file), Buffer.from(`img-${file}`));
    }
  }
}

describe('packs: standard Pet Pack validator, preview & importer', () => {
  it('sanitizes pack ids and rejects path traversal characters', () => {
    assert.equal(sanitizePackId('xiaodi'), 'xiaodi');
    assert.equal(sanitizePackId('../evil/pack'), 'evil-pack');
    assert.equal(sanitizePackId('小滴'), '小滴');
    assert.equal(sanitizePackId('   '), 'pet-pack');
  });

  it('rejects packs missing pack.json, webm/, or referenced animation/meme files', () => {
    const root = mkdtempSync(join(tmpdir(), 'my-pet-packs-invalid-'));
    try {
      const userPacksDir = join(root, 'user-packs');

      // 缺少 pack.json
      const noJson = join(root, 'no-json');
      mkdirSync(join(noJson, 'webm'), { recursive: true });
      writeFileSync(join(noJson, 'webm', 'idle.webm'), Buffer.from('v'));
      assert.throws(() => previewPackFromDirectory({ sourceDir: noJson, userPacksDir }), /pack\.json/);

      // 引用了不存在的动画和表情包
      const missingRef = join(root, 'missing-ref');
      writeStandardPack(
        missingRef,
        {
          id: 'bad',
          name: '坏包',
          animations: {
            idle: ['待机呼吸'],
            click: ['不存在动作'],
          },
          memes: { 不存在表情: '测试' },
        },
        ['待机呼吸'],
      );
      assert.throws(
        () => previewPackFromDirectory({ sourceDir: missingRef, userPacksDir }),
        /不存在动作[\s\S]*不存在表情/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('previews, imports, ignores extra .mov files, supports overwrite & deduplication, and removes cleanly', () => {
    const root = mkdtempSync(join(tmpdir(), 'my-pet-packs-ok-'));
    try {
      const srcDir = join(root, 'xiaodi-pack');
      const userPacksDir = join(root, 'user-packs');
      const builtinPacksDir = join(root, 'builtin-packs');

      writeStandardPack(
        srcDir,
        {
          id: 'xiaodi',
          name: '小滴',
          avatar: 'avatar.png',
          defaultSize: 300,
          defaultCorner: 'bottom-left',
          whisperPrompt: '你是小滴。',
          sleepStartTexts: ['喵……'],
          sleepEndTexts: ['喵～'],
          sleepRefuseTexts: ['困……'],
          animations: {
            idle: ['待机呼吸'],
            drag: ['拖拽悬空'],
            click: ['歪头回应'],
            say: ['歪头回应'],
            moves: {
              speed: 90,
              minDist: 80,
              maxDist: 200,
              margin: 20,
              startHoldSec: 0.4,
              endHoldSec: 0.5,
              actions: [{ name: '朝左慢走', weight: 1, startHoldSec: 0.6, endHoldSec: 0.3 }],
            },
            sleep: [
              { start: ['睡觉-开始'], loop: ['睡觉-循环'], end: ['睡觉-起来'] },
              { start: ['伏地小憩-开始'], loop: ['伏地小憩-循环'], end: ['伏地小憩-起来'] },
            ],
            categories: [{ name: '日常', weight: 20, actions: ['伸懒腰'] }],
            weights: { idle: 70, move: 10 },
          },
          memes: { 猫猫比耶: '开心比耶' },
        },
        [
          '待机呼吸',
          '拖拽悬空',
          '歪头回应',
          '朝左慢走',
          '睡觉-开始',
          '睡觉-循环',
          '睡觉-起来',
          '伏地小憩-开始',
          '伏地小憩-循环',
          '伏地小憩-起来',
          '伸懒腰',
        ],
        ['猫猫比耶.png'],
      );
      writeFileSync(join(srcDir, 'avatar.png'), Buffer.from('png-avatar'));
      writeFileSync(join(srcDir, 'webm', '待机呼吸.mov'), Buffer.from('ignored-mov'));

      const preview = previewPackFromDirectory({ sourceDir: srcDir, userPacksDir });
      assert.equal(preview.suggestedId, 'xiaodi');
      assert.equal(preview.name, '小滴');
      assert.equal(preview.exists, false);
      assert.equal(preview.animationCount, 11);
      assert.equal(preview.memeCount, 1);
      assert.equal(preview.sleepCount, 2);
      assert.equal(preview.categoryCount, 1);
      assert.equal(preview.defaultSize, 300);
      assert.equal(preview.defaultCorner, 'bottom-left');
      assert.ok(preview.avatarDataUrl?.startsWith('data:image/png;base64,'));

      const imported = importPackFromDirectory({ sourceDir: srcDir, userPacksDir });
      assert.equal(imported.id, 'xiaodi');
      assert.equal(imported.name, '小滴');
      assert.equal(imported.defaultSize, 300);
      assert.equal(imported.defaultCorner, 'bottom-left');
      assert.deepEqual(imported.animations.idle, ['待机呼吸']);
      assert.equal(imported.animations.sleep.length, 2);
      assert.equal(imported.animations.moves.minDist, 80);
      assert.equal(imported.animations.moves.startHoldSec, 0.4);
      assert.equal(imported.animations.moves.endHoldSec, 0.5);
      assert.equal(imported.animations.moves.actions[0]?.startHoldSec, 0.6);
      assert.equal(imported.animations.moves.actions[0]?.endHoldSec, 0.3);
      assert.equal(imported.animations.weights.idle, 70);
      assert.equal(imported.memes['猫猫比耶'], '开心比耶');
      assert.ok(existsSync(join(userPacksDir, 'xiaodi', 'pack.json')));
      assert.ok(existsSync(join(userPacksDir, 'xiaodi', 'avatar.png')));
      assert.ok(!existsSync(join(userPacksDir, 'xiaodi', 'webm', '待机呼吸.mov')));

      const previewAgain = previewPackFromDirectory({ sourceDir: srcDir, userPacksDir });
      assert.equal(previewAgain.exists, true);

      // overwrite: true 覆盖更新原包
      const updated = importPackFromDirectory({
        sourceDir: srcDir,
        userPacksDir,
        packId: 'xiaodi',
        name: '小滴 2.0',
        overwrite: true,
      });
      assert.equal(updated.id, 'xiaodi');
      assert.equal(updated.name, '小滴 2.0');

      // overwrite: false 另存为新包
      const copy = importPackFromDirectory({
        sourceDir: srcDir,
        userPacksDir,
        packId: 'xiaodi',
        overwrite: false,
      });
      assert.equal(copy.id, 'xiaodi-2');

      const listed = listInstalledPacks({ userPacksDir, builtinPacksDir });
      assert.equal(listed.length, 2);

      assert.equal(removeUserPack(userPacksDir, 'xiaodi'), true);
      assert.equal(removeUserPack(userPacksDir, '../escape'), false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
