/**
 * 桌宠渲染精灵核心：动画链、拖拽/甩抛/碰撞物理、睡觉状态机、右键菜单、快捷键、气泡与待办/笔记面板。
 * 基于 Electron IPC 与 `pet-asset://` 协议。
 * @module my-pet/renderer/pet/sprite
 */
import { builtinAssetUrl, packAssetUrl } from '../../shared/constants.ts';
import { BUBBLE_OVERLAP_RATIO } from '../../shared/fonts.ts';
import type {
  AppConfig,
  EnvironmentSnapshot,
  PetSayEvent,
  PetSleepEvent,
  ResolvedPet,
  SleepPose,
} from '../../shared/types.ts';
import { mountChatDialog, type ChatDialogMount } from '../../shared/chat/dialog.ts';
import { firstImageFromClipboard } from '../../shared/chat/image-pick.ts';
import type { EncodedImage } from '../../shared/chat/encode.ts';
import {
  buildMemeBranch,
  buildMenuTree,
  isNoMirrorAnimation,
  isSleepAllowedAction,
  MENU_LABELS,
  mountContextMenu,
  type ContextMenuMount,
  type MenuLeaf,
  type MenuNode,
} from '../../shared/menu.ts';
import { createNotePanel, notePanelTopMarginPx, type NotePanel } from '../../shared/note/index.ts';
import { createTodoPanel, todoPanelTopMarginPx, type TodoPanel } from '../../shared/todo/index.ts';
import { speakText } from '../../shared/voice.ts';
import { HIT_BOX, CANVAS_H, STAGE_W, FEET_Y, type DeskGeometry, type Rect } from '../../main/windows/geometry.ts';
import type { PetBridgeApi, PetFlightPeer } from './bridge.ts';
import {
  clampBoxToAreas,
  cornerPosition,
  pickAreaForPoint,
  resolveMotionBounds,
  visibleWindowClamp,
  type BoxInsets,
} from './viewport.ts';

const BUBBLE_TOP_ALLOWANCE = 380;
const DEFAULT_BUBBLE_MS = 10_000;
const ROAM_MIN_DELAY_MS = 12_000;
const ROAM_MAX_DELAY_MS = 28_000;
const DRAG_DISTANCE_PX = 10;
const DRAG_HOLD_MS = 180;
const THROW_STALE_MS = 80;
const THROW_MIN_SPEED = 140;

interface DragSample {
  x: number;
  y: number;
  t: number;
}

export class PetSprite {
  private readonly bridge: PetBridgeApi;
  private readonly root: HTMLElement;
  private config: AppConfig;
  private pet: ResolvedPet;
  private geo: DeskGeometry;
  private scale: number;

  private readonly stageEl: HTMLDivElement;
  private readonly videoSlots: [HTMLVideoElement, HTMLVideoElement];
  private activeVideoIdx: 0 | 1 = 0;
  private playSeq = 0;
  private readonly videoBlobCache = new Map<string, string>();
  private readonly videoPreloading = new Set<string>();
  private readonly hitEl: HTMLDivElement;
  private readonly bubbleEl: HTMLDivElement;

  private boxX = 0;
  private boxY = 0;
  private winX = 0;
  private winY = 0;
  private winW = 0;
  private winH = 0;
  private vx = 0;
  private vy = 0;
  private facing: 'left' | 'right' = 'left';
  private sleeping = false;
  private activeSleepPose: SleepPose | null = null;
  private currentAnim = '';
  private playingOnce = false;
  private hoverBody = false;

  private pointerDown = false;
  private pointerStartX = 0;
  private pointerStartY = 0;
  private dragHoldTimer: number | null = null;
  private dragging = false;
  private dragOffsetX = 0;
  private dragOffsetY = 0;
  private dragSamples: DragSample[] = [];
  private activeArea: Rect | undefined;

  private rafId: number | null = null;
  private lastFrameTs = 0;
  private moving = false;
  private moveSeq = 0;
  private moveAnim = '';
  private moveDir: -1 | 1 = -1;
  private moveMinX = 0;
  private moveMaxX = 0;
  private moveTargetDist = 0;
  private moveWalkedDist = 0;
  private moveCycleWalkedDist = 0;
  private moveStartHoldSec = 0;
  private moveEndHoldSec = 0;
  private moveSpeed = 90;
  private roamTimer: number | null = null;
  private bubbleTimer: number | null = null;

  private menuMount: ContextMenuMount | null = null;
  private chatMount: ChatDialogMount | null = null;
  private todoPanel: TodoPanel | null = null;
  private notePanel: NotePanel | null = null;

  private peers: Record<string, PetFlightPeer> = {};
  private lastCollideAt = 0;
  private disposed = false;

  private readonly unsubs: Array<() => void> = [];

  constructor(opts: {
    bridge: PetBridgeApi;
    root: HTMLElement;
    config: AppConfig;
    pet: ResolvedPet;
    geo: DeskGeometry;
    scale: number;
    sleeping: boolean;
  }) {
    this.bridge = opts.bridge;
    this.root = opts.root;
    this.config = opts.config;
    this.pet = opts.pet;
    this.geo = opts.geo;
    this.scale = opts.scale;
    this.sleeping = opts.sleeping;

    this.stageEl = document.createElement('div');
    this.stageEl.className = 'pet-stage';

    const makeVideo = (visible: boolean): HTMLVideoElement => {
      const el = document.createElement('video');
      el.className = 'pet-video';
      el.autoplay = true;
      el.muted = true;
      el.playsInline = true;
      el.loop = true;
      el.preload = 'auto';
      el.style.opacity = visible ? '1' : '0';
      return el;
    };
    this.videoSlots = [makeVideo(true), makeVideo(false)];

    this.hitEl = document.createElement('div');
    this.hitEl.className = 'pet-hit';

    this.bubbleEl = document.createElement('div');
    this.bubbleEl.className = 'pet-bubble';

    this.stageEl.append(this.videoSlots[0], this.videoSlots[1], this.hitEl, this.bubbleEl);
    this.root.appendChild(this.stageEl);
    this.syncNameTooltip();

    this.preloadHotAnimations();
    this.initPosition();
    this.bindEvents();
    this.layoutStage();

    if (this.sleeping) {
      this.enterSleepAnimation();
    } else {
      this.playIdle();
      this.scheduleNextRoam();
    }
  }

  private get stageW(): number {
    return this.pet.size;
  }

  private get stageH(): number {
    return (this.stageW * CANVAS_H) / STAGE_W;
  }

  private get bottomPad(): number {
    return (this.stageH * (CANVAS_H - FEET_Y)) / CANVAS_H;
  }

  private get bodyInsets(): BoxInsets {
    return {
      left: (this.stageW * HIT_BOX.x0) / STAGE_W,
      right: (this.stageW * (STAGE_W - HIT_BOX.x1)) / STAGE_W,
      top: (this.stageH * HIT_BOX.y0) / CANVAS_H,
      bottom: this.bottomPad,
    };
  }

  private initPosition(): void {
    const pos = cornerPosition(this.geo, this.pet.corner, this.stageW, this.stageH, this.bodyInsets);
    const clamped = clampBoxToAreas(this.geo, pos.x, pos.y, this.stageW, this.stageH, undefined, this.bodyInsets);
    this.boxX = clamped.x;
    this.boxY = clamped.y;
    this.activeArea = clamped.area;
  }

  private syncNameTooltip(): void {
    this.hitEl.title = this.config.nameTooltipEnabled ? this.pet.name : '';
  }

  public updateConfig(config: AppConfig, pet: ResolvedPet): void {
    const packChanged = this.pet.packId !== pet.packId;
    this.config = config;
    this.pet = pet;
    this.syncNameTooltip();
    if (packChanged) {
      this.clearVideoBlobCache();
      this.preloadHotAnimations();
    }
    const clamped = clampBoxToAreas(this.geo, this.boxX, this.boxY, this.stageW, this.stageH, undefined, this.bodyInsets);
    this.boxX = clamped.x;
    this.boxY = clamped.y;
    this.layoutStage();
  }

  public updateGeometry(geo: DeskGeometry): void {
    this.geo = geo;
    const clamped = clampBoxToAreas(this.geo, this.boxX, this.boxY, this.stageW, this.stageH, undefined, this.bodyInsets);
    this.boxX = clamped.x;
    this.boxY = clamped.y;
    this.layoutStage();
  }

  /** 将宠物包围盒与窗口尺寸/偏移同步到主进程。 */
  private layoutStage(): void {
    const noteScale = this.pet.notePanelScale === 'compact' ? 0.85 : this.pet.notePanelScale === 'spacious' ? 1.25 : 1;
    const neededTop = Math.max(
      BUBBLE_TOP_ALLOWANCE,
      todoPanelTopMarginPx(this.config.font, this.stageW),
      notePanelTopMarginPx(this.config.font, this.stageW, noteScale),
    );
    const marginX = Math.max(180, Math.round(this.stageW * 0.5));
    const marginT = Math.max(Math.round(this.stageW * 0.5), neededTop);
    const marginB = Math.max(180, Math.round(this.stageW * 0.35));

    const winW = Math.round(this.stageW + marginX * 2);
    const winH = Math.round(this.stageH + marginT + marginB);
    const winX = Math.round(this.boxX - marginX);
    const winY = Math.round(this.boxY - marginT);
    this.winX = winX;
    this.winY = winY;
    this.winW = winW;
    this.winH = winH;

    this.stageEl.style.left = `${marginX}px`;
    this.stageEl.style.top = `${marginT}px`;
    this.stageEl.style.width = `${this.stageW}px`;
    this.stageEl.style.height = `${this.stageH}px`;
    this.stageEl.style.setProperty('--my-pet-bubble-overlap', `${Math.round(this.stageW * BUBBLE_OVERLAP_RATIO)}px`);

    const hitLeft = (HIT_BOX.x0 / STAGE_W) * this.stageW;
    const hitTop = (HIT_BOX.y0 / CANVAS_H) * this.stageH;
    const hitW = ((HIT_BOX.x1 - HIT_BOX.x0) / STAGE_W) * this.stageW;
    const hitH = ((HIT_BOX.y1 - HIT_BOX.y0) / CANVAS_H) * this.stageH;
    this.hitEl.style.left = `${hitLeft}px`;
    this.hitEl.style.top = `${hitTop}px`;
    this.hitEl.style.width = `${hitW}px`;
    this.hitEl.style.height = `${hitH}px`;

    this.applyFacingTransform();

    this.bridge.setBounds(
      winX,
      winY,
      winW,
      winH,
      this.boxX,
      this.boxY,
      this.stageW,
      this.bottomPad,
      this.vx,
      this.vy,
      marginX,
      marginT,
    );
    this.syncInputRegions();
  }

  private inputBusy(): boolean {
    return this.pointerDown || this.dragging || Boolean(this.menuMount || this.chatMount || this.todoPanel || this.notePanel);
  }

  private syncInputBusy(): void {
    this.bridge.setInputBusy(this.inputBusy());
  }

  private syncInputRegions(): void {
    const rects: Array<{ x: number; y: number; width: number; height: number }> = [];
    const addEl = (el: HTMLElement | null | undefined) => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        rects.push({ x: r.left, y: r.top, width: r.width, height: r.height });
      }
    };
    if (this.menuMount) {
      for (const col of this.menuMount.el.querySelectorAll<HTMLElement>('.my-pet-menu-column')) {
        if (col.style.display !== 'none') addEl(col);
      }
    }
    if (this.chatMount) addEl(this.chatMount.el);
    if (this.bubbleEl.classList.contains('visible')) addEl(this.bubbleEl);
    this.bridge.setInputRegions({ dragging: this.dragging, rects });
  }

  private get activeVideoEl(): HTMLVideoElement {
    return this.videoSlots[this.activeVideoIdx];
  }

  private get standbyVideoEl(): HTMLVideoElement {
    return this.videoSlots[this.activeVideoIdx === 0 ? 1 : 0];
  }

  private applyFacingTransform(): void {
    const tf = this.facing === 'right' ? 'scaleX(-1)' : 'none';
    this.videoSlots[0].style.transform = tf;
    this.videoSlots[1].style.transform = tf;
  }

  private resetFacing(): void {
    if (this.facing !== 'left') {
      this.facing = 'left';
      this.applyFacingTransform();
    }
  }

  private animUrl(name: string): string {
    return packAssetUrl(this.pet.packId, `webm/${name}.webm`);
  }

  private clearVideoBlobCache(): void {
    for (const blobUrl of this.videoBlobCache.values()) {
      URL.revokeObjectURL(blobUrl);
    }
    this.videoBlobCache.clear();
    this.videoPreloading.clear();
    for (const slot of this.videoSlots) {
      delete slot.dataset.anim;
    }
  }

  private preloadAnimations(names: readonly string[]): void {
    const packId = this.pet.packId;
    for (const raw of names) {
      const name = raw.trim();
      if (!name || this.videoBlobCache.has(name) || this.videoPreloading.has(name)) continue;
      this.videoPreloading.add(name);
      void fetch(this.animUrl(name))
        .then((res) => (res.ok ? res.blob() : null))
        .then((blob) => {
          if (!blob || this.disposed || this.pet.packId !== packId) return;
          if (!this.videoBlobCache.has(name)) {
            this.videoBlobCache.set(name, URL.createObjectURL(blob));
          }
        })
        .catch(() => undefined)
        .finally(() => {
          this.videoPreloading.delete(name);
        });
    }
  }

  private preloadHotAnimations(): void {
    const a = this.pet.animations;
    this.preloadAnimations([
      ...a.idle,
      ...a.drag,
      ...a.click,
      ...a.moves.actions.map((m) => m.name),
    ]);
  }

  private playVideo(name: string, loop: boolean, onEnded?: () => void): void {
    if (!name) return;
    const seq = ++this.playSeq;
    this.currentAnim = name;
    this.playingOnce = !loop;
    if (isNoMirrorAnimation(this.pet.animations.categories, name) && this.facing === 'right') {
      this.facing = 'left';
      this.applyFacingTransform();
    }

    const url = this.videoBlobCache.get(name) ?? this.animUrl(name);
    if (!this.videoBlobCache.has(name)) this.preloadAnimations([name]);

    const cur = this.activeVideoEl;
    if (cur.dataset.anim === name && cur.readyState >= 2) {
      cur.loop = loop;
      cur.onended = onEnded ?? null;
      if (!loop) cur.currentTime = 0;
      void cur.play().catch(() => undefined);
      return;
    }

    const nextIdx: 0 | 1 = this.activeVideoIdx === 0 ? 1 : 0;
    const next = this.standbyVideoEl;
    const sameSrc = next.dataset.anim === name && Boolean(next.src);

    next.loop = loop;
    next.onended = onEnded ?? null;

    let swapped = false;
    const commitSwap = () => {
      if (swapped || this.disposed || seq !== this.playSeq) return;
      swapped = true;
      next.style.opacity = '1';
      cur.style.opacity = '0';
      cur.onended = null;
      cur.pause();
      this.activeVideoIdx = nextIdx;
    };

    if (sameSrc && next.readyState >= 2) {
      next.currentTime = 0;
      void next.play().catch(() => undefined);
      commitSwap();
      return;
    }

    next.dataset.anim = name;
    next.src = url;
    next.addEventListener('loadeddata', commitSwap, { once: true });
    void next
      .play()
      .then(() => {
        if (next.readyState >= 2) commitSwap();
      })
      .catch(() => undefined);
  }

  public playIdle(): void {
    if (this.sleeping) return;
    this.playingOnce = false;
    if (!this.moving) this.resetFacing();
    const idleAnim = this.pickRandom(this.pet.animations.idle);
    if (idleAnim) this.playVideo(idleAnim, true);
  }

  public playOnce(name: string): void {
    if (!name) return;
    this.stopMove();
    this.playVideo(name, false, () => {
      if (!this.disposed && !this.sleeping && !this.dragging) {
        this.playIdle();
      }
    });
  }

  private pickRandom<T>(arr: readonly T[]): T | undefined {
    if (!arr.length) return undefined;
    return arr[Math.floor(Math.random() * arr.length)];
  }

  private pickWeighted<T extends { weight: number }>(arr: readonly T[]): T | undefined {
    const valid = arr.filter((item) => item.weight > 0);
    if (!valid.length) return this.pickRandom(arr);
    const total = valid.reduce((sum, item) => sum + item.weight, 0);
    let roll = Math.random() * total;
    for (const item of valid) {
      roll -= item.weight;
      if (roll <= 0) return item;
    }
    return valid[valid.length - 1];
  }

  // ==================== 漫游与物理 ====================

  private scheduleNextRoam(): void {
    if (this.roamTimer !== null) clearTimeout(this.roamTimer);
    if (this.disposed || this.sleeping) return;
    const delay = ROAM_MIN_DELAY_MS + Math.random() * (ROAM_MAX_DELAY_MS - ROAM_MIN_DELAY_MS);
    this.roamTimer = window.setTimeout(() => {
      this.roamTimer = null;
      this.performIdleDecision();
    }, delay);
  }

  private performIdleDecision(): void {
    if (this.disposed || this.sleeping || this.dragging || this.rafId !== null || this.inputBusy()) {
      this.scheduleNextRoam();
      return;
    }
    const { weights, moves, categories } = this.pet.animations;
    const canMove = !this.pet.fixedEnabled && moves.actions.length > 0;
    const activeCats = categories.filter((c) => c.actions.length > 0 && c.weight > 0);
    const moveWeight = canMove ? weights.move : 0;
    const idleWeight = weights.idle;
    const total = idleWeight + moveWeight + activeCats.reduce((sum, c) => sum + c.weight, 0);

    if (total <= 0) {
      this.scheduleNextRoam();
      return;
    }

    let roll = Math.random() * total;
    if (roll < idleWeight) {
      if (this.pet.animations.idle.length > 1) this.playIdle();
      this.scheduleNextRoam();
      return;
    }
    roll -= idleWeight;

    if (roll < moveWeight) {
      this.startRandomWalk();
      return;
    }
    roll -= moveWeight;

    for (const cat of activeCats) {
      roll -= cat.weight;
      if (roll <= 0) {
        const picked = this.pickWeighted(cat.actions);
        if (picked) this.playOnce(picked.name);
        break;
      }
    }
    this.scheduleNextRoam();
  }

  private startRandomWalk(forcedAnim?: string): void {
    const moves = this.pet.animations.moves;
    const action = forcedAnim
      ? (moves.actions.find((m) => m.name === forcedAnim) ?? { name: forcedAnim, weight: 1 })
      : this.pickWeighted(moves.actions);
    const chosen = action?.name;
    if (!chosen || !action) return;
    this.stopThrow();
    if (this.roamTimer !== null) {
      clearTimeout(this.roamTimer);
      this.roamTimer = null;
    }
    const confine = this.config.confineToScreen
      ? (this.activeArea ?? pickAreaForPoint(this.geo.areas, this.boxX + this.stageW / 2, this.boxY + this.stageH / 2))
      : undefined;
    const bounds = resolveMotionBounds(
      this.geo.areas,
      this.boxX,
      this.boxY,
      this.stageW,
      this.stageH,
      confine,
      this.bodyInsets,
    );
    const margin = moves.margin ?? 16;
    const minDist = moves.minDist ?? 100;
    const maxDist = Math.max(minDist, moves.maxDist ?? 260);
    const minX = Math.min(bounds.maxX, bounds.minX + margin);
    const maxX = Math.max(minX, bounds.maxX - margin);
    const spaceLeft = Math.max(0, this.boxX - minX);
    const spaceRight = Math.max(0, maxX - this.boxX);
    if (Math.max(spaceLeft, spaceRight) < 32) {
      if (forcedAnim) this.playOnce(chosen);
      this.scheduleNextRoam();
      return;
    }

    let dir: -1 | 1;
    if (spaceLeft >= minDist && spaceRight >= minDist) {
      dir = Math.random() < 0.5 ? -1 : 1;
    } else if (spaceLeft >= minDist) {
      dir = -1;
    } else if (spaceRight >= minDist) {
      dir = 1;
    } else {
      dir = spaceRight > spaceLeft ? 1 : -1;
    }

    const available = dir > 0 ? spaceRight : spaceLeft;
    const desiredDist = minDist + Math.random() * (maxDist - minDist);
    const moveId = ++this.moveSeq;

    this.moveAnim = chosen;
    this.moveDir = dir;
    this.moveMinX = minX;
    this.moveMaxX = maxX;
    this.moveTargetDist = Math.min(available, desiredDist);
    this.moveWalkedDist = 0;
    this.moveCycleWalkedDist = 0;
    this.moveStartHoldSec = action.startHoldSec ?? moves.startHoldSec ?? 0;
    this.moveEndHoldSec = action.endHoldSec ?? moves.endHoldSec ?? 0;
    this.moveSpeed = moves.speed ?? 95;
    this.facing = dir > 0 ? 'right' : 'left';
    this.applyFacingTransform();
    this.moving = true;

    const playCycle = () => {
      this.moveCycleWalkedDist = 0;
      this.playVideo(chosen, false, () => {
        if (this.disposed || this.sleeping || this.dragging || !this.moving || this.moveSeq !== moveId) {
          return;
        }
        if (
          this.moveCycleWalkedDist > 0 &&
          this.moveWalkedDist < this.moveTargetDist &&
          this.moveMaxX > this.moveMinX
        ) {
          playCycle();
          return;
        }
        this.finishMove();
      });
    };

    playCycle();
    this.ensureFrameLoop();
  }

  private isInMoveWindow(): boolean {
    if (this.moveStartHoldSec <= 0 && this.moveEndHoldSec <= 0) return true;
    const video = this.activeVideoEl;
    if (video.dataset.anim !== this.moveAnim || video.readyState < 2) return false;
    const t = video.currentTime;
    if (t < this.moveStartHoldSec) return false;
    const dur = video.duration;
    if (Number.isFinite(dur) && dur > 0 && this.moveEndHoldSec > 0) {
      if (t > Math.max(this.moveStartHoldSec, dur - this.moveEndHoldSec)) return false;
    }
    return true;
  }

  private finishMove(): void {
    this.moving = false;
    this.moveSeq++;
    this.stopThrow();
    this.resetFacing();
    this.activeArea = pickAreaForPoint(this.geo.areas, this.boxX + this.stageW / 2, this.boxY + this.stageH / 2);
    this.layoutStage();
    this.playIdle();
    this.scheduleNextRoam();
  }

  private stopMove(): void {
    this.moving = false;
    this.moveSeq++;
    this.resetFacing();
  }

  private stopThrow(): void {
    this.vx = 0;
    this.vy = 0;
  }

  private ensureFrameLoop(): void {
    if (this.rafId !== null) return;
    this.lastFrameTs = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTs) / 1000));
      this.lastFrameTs = now;
      let keepGoing = false;

      if (this.moving && !this.dragging && !this.sleeping) {
        if (this.isInMoveWindow()) {
          const stepDist = this.moveSpeed * dt;
          let nextX = this.boxX + this.moveDir * stepDist;
          if (nextX <= this.moveMinX) {
            nextX = this.moveMinX;
            if (this.moveMaxX > this.moveMinX) {
              this.moveDir = 1;
              this.facing = 'right';
            }
          } else if (nextX >= this.moveMaxX) {
            nextX = this.moveMaxX;
            if (this.moveMaxX > this.moveMinX) {
              this.moveDir = -1;
              this.facing = 'left';
            }
          }
          const moved = Math.abs(nextX - this.boxX);
          this.moveWalkedDist += moved;
          this.moveCycleWalkedDist += moved;
          this.boxX = nextX;
          this.layoutStage();
        }
        keepGoing = true;
      } else if (!this.dragging && (Math.abs(this.vx) > 6 || Math.abs(this.vy) > 6)) {
        const p = this.config.physics;
        this.vy += p.gravity * dt;
        const airDrag = Math.pow(0.992, dt * 60);
        this.vx *= airDrag;
        this.vy *= airDrag;
        this.boxX += this.vx * dt;
        this.boxY += this.vy * dt;

        const confine = this.config.confineToScreen ? this.activeArea : undefined;
        const { minX, maxX, minY, maxY, area } = resolveMotionBounds(
          this.geo.areas,
          this.boxX,
          this.boxY,
          this.stageW,
          this.stageH,
          confine,
          this.bodyInsets,
        );

        if (this.boxX < minX) {
          this.boxX = minX;
          this.vx = Math.abs(this.vx) * p.restitution;
          this.pulseSquash(0.86, 1.14);
        } else if (this.boxX > maxX) {
          this.boxX = maxX;
          this.vx = -Math.abs(this.vx) * p.restitution;
          this.pulseSquash(0.86, 1.14);
        }

        if (this.boxY < minY) {
          this.boxY = minY;
          this.vy = p.ceilingBounce ? Math.abs(this.vy) * p.restitution : 0;
          this.pulseSquash(1.14, 0.86);
        } else if (this.boxY >= maxY) {
          this.boxY = maxY;
          if (Math.abs(this.vy) > 120) {
            this.vy = -Math.abs(this.vy) * p.restitution;
            this.pulseSquash(1.18, 0.84);
          } else {
            this.vy = 0;
            this.vx *= Math.exp(-p.groundFriction * dt);
          }
        }

        if (p.petCollision) this.checkPeerCollision();
        this.layoutStage();
        if (Math.abs(this.vx) > 8 || Math.abs(this.vy) > 8 || this.boxY < maxY - 1) {
          keepGoing = true;
        } else {
          this.vx = 0;
          this.vy = 0;
          this.activeArea = area;
          this.layoutStage();
          if (!this.sleeping) this.playIdle();
        }
      }

      if (keepGoing && !this.disposed) {
        this.rafId = requestAnimationFrame(step);
      } else {
        this.rafId = null;
      }
    };
    this.rafId = requestAnimationFrame(step);
  }

  private checkPeerCollision(): void {
    const now = performance.now();
    if (now - this.lastCollideAt < 350) return;
    const cx = this.boxX + this.stageW / 2;
    const cy = this.boxY + this.stageH / 2;
    for (const [peerId, peer] of Object.entries(this.peers)) {
      if (peerId === this.pet.id || peer.size <= 0) continue;
      const pcx = peer.x + peer.size / 2;
      const pcy = peer.y + (peer.size * CANVAS_H) / STAGE_W / 2;
      const minDist = (this.stageW + peer.size) * 0.28;
      const dx = pcx - cx;
      const dy = pcy - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > 0 && dist < minDist) {
        this.lastCollideAt = now;
        const nx = dx / dist;
        const ny = dy / dist;
        const speed = Math.min(3600, Math.hypot(this.vx, this.vy) * 0.92);
        this.bridge.reportCollide(peerId, nx * speed, ny * speed - 220, true);
        this.vx = -nx * speed * 0.6;
        this.vy = -Math.abs(ny * speed) - 180;
        const colAnim = this.pickRandom(this.pet.animations.collide);
        if (colAnim && !this.sleeping) this.playOnce(colAnim);
        break;
      }
    }
  }

  private pulseSquash(sx: number, sy: number): void {
    const strength = 0.6;
    const ax = 1 + (sx - 1) * strength;
    const ay = 1 + (sy - 1) * strength;
    this.stageEl.style.transition = 'transform 90ms ease-out';
    this.stageEl.style.transform = `scale(${ax.toFixed(3)}, ${ay.toFixed(3)})`;
    window.setTimeout(() => {
      if (this.disposed) return;
      this.stageEl.style.transition = 'transform 220ms cubic-bezier(0.34, 1.56, 0.64, 1)';
      this.stageEl.style.transform = 'scale(1, 1)';
    }, 90);
  }

  private playClickSound(): void {
    if (!this.config.clickSoundEnabled) return;
    const audio = new Audio(builtinAssetUrl('sound/click-duck.wav'));
    audio.volume = 0.6;
    void audio.play().catch(() => undefined);
  }

  // ==================== 气泡与面板 ====================

  private clearBubbleTimer(): void {
    if (this.bubbleTimer !== null) {
      clearTimeout(this.bubbleTimer);
      this.bubbleTimer = null;
    }
  }

  private hideBubble(): void {
    this.clearBubbleTimer();
    if (this.todoPanel || this.notePanel) return;
    this.bubbleEl.classList.remove('visible', 'panel-mode');
    this.bubbleEl.replaceChildren();
    this.syncInputRegions();
  }

  public showSayBubble(event: PetSayEvent): void {
    if (this.todoPanel || this.notePanel) return;
    this.clearBubbleTimer();
    this.bubbleEl.classList.remove('panel-mode');
    this.bubbleEl.replaceChildren();

    const textEl = document.createElement('div');
    textEl.textContent = event.text;
    this.bubbleEl.appendChild(textEl);

    if (event.imageUrl) {
      const img = document.createElement('img');
      img.className = 'pet-bubble-img';
      img.src = event.imageUrl;
      img.alt = '';
      this.bubbleEl.appendChild(img);
    }

    this.bubbleEl.classList.add('visible');
    this.syncInputRegions();

    if (!this.sleeping) {
      if (event.action) {
        this.playOnce(event.action);
      } else if (event.kind === 'chat' || event.kind === 'whisper') {
        const sayAnim = this.pickRandom(this.pet.animations.say);
        if (sayAnim) this.playOnce(sayAnim);
      }
    }

    const duration = event.durationMs ?? DEFAULT_BUBBLE_MS;
    if (event.speak) {
      void speakText(event.text).finally(() => {
        if (!this.disposed) {
          this.bubbleTimer = window.setTimeout(() => this.hideBubble(), 2500);
        }
      });
    } else {
      this.bubbleTimer = window.setTimeout(() => this.hideBubble(), duration);
    }
  }

  public showEnvironmentBubble(env: EnvironmentSnapshot): void {
    if (this.todoPanel || this.notePanel) return;
    this.clearBubbleTimer();
    this.bubbleEl.classList.remove('panel-mode');
    const wrap = document.createElement('div');
    wrap.className = 'pet-bubble-env';
    if (env.error || !env.weatherText) {
      wrap.textContent = `天气查询失败：${env.error || '暂时无法获取'}`;
    } else {
      const head = document.createElement('div');
      head.className = 'pet-bubble-env-head';
      head.textContent = `${env.city || '当前位置'} · ${env.weatherText}${env.temperatureC !== undefined ? ` ${env.temperatureC}℃` : ''}`;
      const meta = document.createElement('div');
      meta.className = 'pet-bubble-env-meta';
      const parts: string[] = [];
      if (env.feelsLikeC !== undefined) parts.push(`体感 ${env.feelsLikeC}℃`);
      if (env.humidity !== undefined) parts.push(`湿度 ${env.humidity}%`);
      if (env.windSpeedKmh !== undefined) parts.push(`风速 ${env.windSpeedKmh}km/h`);
      meta.textContent = parts.join(' · ') || '实时天气';
      wrap.append(head, meta);
    }
    this.bubbleEl.replaceChildren(wrap);
    this.bubbleEl.classList.add('visible');
    this.syncInputRegions();
    this.bubbleTimer = window.setTimeout(() => this.hideBubble(), 10_000);
  }

  // ==================== 睡觉状态机 ====================

  private enterSleepAnimation(): void {
    this.stopMove();
    this.stopThrow();
    const pose = this.pickRandom(this.pet.animations.sleep);
    this.activeSleepPose = pose ?? null;
    if (!pose) return;
    const startAnim = this.pickRandom(pose.start);
    const loopAnim = this.pickRandom(pose.loop) ?? this.pickRandom(this.pet.animations.idle);
    if (startAnim && startAnim !== loopAnim) {
      this.playVideo(startAnim, false, () => {
        if (!this.disposed && this.sleeping && loopAnim) this.playVideo(loopAnim, true);
      });
    } else if (loopAnim) {
      this.playVideo(loopAnim, true);
    }
  }

  public handleSleepEvent(event: PetSleepEvent): void {
    this.sleeping = event.sleeping;
    if (event.text) {
      this.showSayBubble({
        petId: this.pet.id,
        text: event.text,
        kind: 'sleep',
        durationMs: 7000,
        speak: false,
        ts: event.ts,
      });
    }
    if (this.sleeping) {
      this.enterSleepAnimation();
    } else {
      const pose = this.activeSleepPose ?? this.pickRandom(this.pet.animations.sleep);
      this.activeSleepPose = null;
      const endAnim = pose ? this.pickRandom(pose.end) : undefined;
      if (endAnim) {
        this.playOnce(endAnim);
      } else {
        this.playIdle();
      }
      this.scheduleNextRoam();
    }
  }

  // ==================== 面板与右键菜单 ====================

  private visibleClampRect() {
    if (this.winW > 0 && this.winH > 0) {
      const confine = this.config.confineToScreen ? this.activeArea : undefined;
      return visibleWindowClamp(
        this.geo.areas,
        { x: this.winX, y: this.winY, width: this.winW, height: this.winH },
        this.boxX,
        this.boxY,
        this.stageW,
        this.stageH,
        confine,
        this.bodyInsets,
      );
    }
    return { x: 8, y: 8, w: window.innerWidth - 16, h: window.innerHeight - 16 };
  }

  private openMenu(clientX: number, clientY: number): void {
    this.closeMenu();
    this.stopThrow();
    const wasMoving = this.moving;
    this.stopMove();
    if (wasMoving && !this.sleeping) {
      this.playIdle();
      this.scheduleNextRoam();
    }

    const tools: MenuNode[] = [
      { label: MENU_LABELS['open-chat'], action: 'open-chat' },
      { label: MENU_LABELS['open-settings'], action: 'open-settings' },
      { label: MENU_LABELS['show-environment'], action: 'show-environment' },
      { label: MENU_LABELS.todo, action: 'todo', hint: 'D' },
      { label: MENU_LABELS.note, action: 'note', hint: 'N' },
      { label: MENU_LABELS.whisper, action: 'whisper' },
      { label: MENU_LABELS.chat, action: 'chat', hint: 'T' },
    ];
    const memeBranch = buildMemeBranch({
      packId: this.pet.packId,
      memes: this.pet.memes,
      memeFiles: this.pet.memeFiles,
      chatImageEnabled: this.pet.chatImageEnabled,
      chatImageLimit: this.pet.chatImageLimit,
    });
    if (memeBranch) tools.push(memeBranch);
    if (this.pet.animations.sleep.length > 0) {
      tools.push({ label: this.sleeping ? '起来' : '睡觉', action: this.sleeping ? 'wake' : 'sleep', hint: 'Z' });
    }
    const animTree = buildMenuTree(this.pet.animations);
    const tail: MenuNode[] = [
      { label: MENU_LABELS.hide, action: 'hide' },
      { label: MENU_LABELS.home, action: 'home' },
    ];
    const tree = [...tools, ...animTree, ...tail];

    this.bridge.setInteractive(true);
    const m = mountContextMenu({
      tree,
      x: clientX,
      y: clientY,
      clamp: this.visibleClampRect(),
      onAction: (leaf) => this.onMenuAction(leaf),
      onLayout: () => this.syncInputRegions(),
      onClose: () => {
        this.menuMount = null;
        this.syncInputBusy();
        this.syncInputRegions();
        if (!this.inputBusy()) this.bridge.setInteractive(false);
      },
    });
    this.menuMount = m;
    this.syncInputBusy();
    this.syncInputRegions();
  }

  private closeMenu(): void {
    if (!this.menuMount) return;
    this.menuMount.close();
    this.menuMount = null;
    this.syncInputBusy();
    this.syncInputRegions();
  }

  private onMenuAction(leaf: MenuLeaf): void {
    this.closeMenu();
    if (this.sleeping && !isSleepAllowedAction(leaf.action)) {
      const refuse = this.pickRandom(this.pet.sleepRefuseTexts);
      if (refuse) {
        this.showSayBubble({
          petId: this.pet.id,
          text: refuse,
          kind: 'sleep',
          durationMs: 7000,
          speak: false,
          ts: Date.now(),
        });
      }
      return;
    }

    switch (leaf.action) {
      case 'open-chat':
        void this.bridge.openChat(this.pet.id);
        return;
      case 'open-settings':
        void this.bridge.openSettings();
        return;
      case 'show-environment':
        void this.bridge.queryEnvironment(this.pet.id, true);
        return;
      case 'todo':
        this.toggleTodo();
        return;
      case 'note':
        this.toggleNote();
        return;
      case 'whisper':
        void this.bridge.triggerWhisper(this.pet.id, leaf.image);
        return;
      case 'chat':
        this.openQuickChat();
        return;
      case 'sleep':
        void this.bridge.setSleep(this.pet.id, true);
        return;
      case 'wake':
        void this.bridge.setSleep(this.pet.id, false);
        return;
      case 'hide':
        void this.bridge.setVisible(this.pet.id, false);
        return;
      case 'home':
        this.stopMove();
        this.stopThrow();
        this.initPosition();
        this.layoutStage();
        return;
      default:
        break;
    }

    if (leaf.anim) {
      if (this.pet.animations.moves.actions.some((m) => m.name === leaf.anim)) {
        this.startRandomWalk(leaf.anim);
      } else {
        this.playOnce(leaf.anim);
      }
    }
  }

  private async captureEncoded(): Promise<EncodedImage> {
    const shot = await this.bridge.captureScreen();
    if (!shot) throw new Error('未能获取屏幕画面');
    const mediaType: EncodedImage['mediaType'] =
      shot.mediaType === 'image/png' || shot.mediaType === 'image/webp' || shot.mediaType === 'image/gif'
        ? shot.mediaType
        : 'image/jpeg';
    return {
      base64: shot.data,
      mediaType,
      bytes: shot.bytes,
      width: shot.width,
      height: shot.height,
      resized: true,
      previewUrl: `data:${mediaType};base64,${shot.data}`,
    };
  }

  private openQuickChat(initialImage?: File, initialEncoded?: EncodedImage): void {
    if (this.chatMount) {
      this.chatMount.close();
      this.chatMount = null;
      return;
    }
    this.bridge.setInteractive(true);
    this.bridge.requestKeyboardFocus();
    const mount = mountChatDialog({
      petId: this.pet.id,
      getAnchor: () => {
        const hit = this.hitEl.getBoundingClientRect();
        return { x: Math.max(8, hit.right + 8), y: Math.max(8, hit.top + 8) };
      },
      ...(initialImage ? { initialImage } : {}),
      ...(initialEncoded ? { initialEncoded } : {}),
      capture: () => this.captureEncoded(),
      clamp: () => this.visibleClampRect(),
      onPlace: () => this.syncInputRegions(),
      onOpenFullChat: () => void this.bridge.openChat(this.pet.id),
      onClose: () => {
        this.chatMount = null;
        this.syncInputBusy();
        this.syncInputRegions();
        if (!this.inputBusy()) this.bridge.setInteractive(false);
      },
    });
    this.chatMount = mount;
    this.syncInputBusy();
    this.syncInputRegions();
  }

  private toggleTodo(): void {
    if (this.todoPanel) {
      this.closeTodo();
      return;
    }
    if (this.notePanel) this.closeNote();
    this.clearBubbleTimer();
    const panel = createTodoPanel({
      baseUrl: 'ipc://todos',
      onClose: () => this.closeTodo(),
      keepOpenOn: (target) => target instanceof Element && target.closest('.pet-hit') !== null,
      onOpenNotesForTodo: (todoId) => this.openNotePanel(todoId),
      onOpenNotes: () => this.openNotePanel(null),
    });
    this.bubbleEl.classList.remove('my-pet-note-bubble');
    this.bubbleEl.classList.add('visible', 'panel-mode', 'my-pet-todo-bubble');
    this.bubbleEl.replaceChildren(panel.el);
    this.todoPanel = panel;
    this.bridge.setInteractive(true);
    this.syncInputBusy();
    this.syncInputRegions();
  }

  private closeTodo(): void {
    if (!this.todoPanel) return;
    this.todoPanel.dispose();
    this.todoPanel = null;
    this.bubbleEl.classList.remove('visible', 'panel-mode', 'my-pet-todo-bubble');
    this.bubbleEl.replaceChildren();
    this.syncInputBusy();
    this.syncInputRegions();
    if (!this.inputBusy()) this.bridge.setInteractive(false);
  }

  private toggleNote(): void {
    if (this.notePanel) {
      this.closeNote();
      return;
    }
    this.openNotePanel(null);
  }

  private openNotePanel(todoId: string | null): void {
    if (this.todoPanel) this.closeTodo();
    this.clearBubbleTimer();
    const scaleNum = this.pet.notePanelScale === 'compact' ? 0.85 : this.pet.notePanelScale === 'spacious' ? 1.25 : 1;
    const panel = createNotePanel({
      baseUrl: 'ipc://notes',
      todosUrl: 'ipc://todos',
      onClose: () => this.closeNote(),
      keepOpenOn: (target) => target instanceof Element && target.closest('.pet-hit') !== null,
      onOpenTodo: () => {
        this.closeNote();
        this.toggleTodo();
      },
      scale: scaleNum,
    });
    this.bubbleEl.classList.remove('my-pet-todo-bubble');
    this.bubbleEl.classList.add('visible', 'panel-mode', 'my-pet-note-bubble');
    this.bubbleEl.replaceChildren(panel.el);
    this.notePanel = panel;
    if (todoId) panel.showNotesForTodo(todoId);
    this.bridge.setInteractive(true);
    this.syncInputBusy();
    this.syncInputRegions();
  }

  private closeNote(): void {
    if (!this.notePanel) return;
    this.notePanel.dispose();
    this.notePanel = null;
    this.bubbleEl.classList.remove('visible', 'panel-mode', 'my-pet-note-bubble');
    this.bubbleEl.replaceChildren();
    this.syncInputBusy();
    this.syncInputRegions();
    if (!this.inputBusy()) this.bridge.setInteractive(false);
  }

  // ==================== 输入与事件绑定 ====================

  private bindEvents(): void {
    this.hitEl.addEventListener('mouseenter', () => {
      this.hoverBody = true;
      this.bridge.setInteractive(true);
    });
    this.hitEl.addEventListener('mouseleave', () => {
      this.hoverBody = false;
      if (!this.inputBusy()) this.bridge.setInteractive(false);
    });

    this.hitEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.openMenu(e.clientX, e.clientY);
    });

    const clearDragHoldTimer = () => {
      if (this.dragHoldTimer !== null) {
        clearTimeout(this.dragHoldTimer);
        this.dragHoldTimer = null;
      }
    };

    const enterDragging = (screenX: number, screenY: number) => {
      if (this.dragging || !this.pointerDown) return;
      clearDragHoldTimer();
      this.stopMove();
      this.stopThrow();
      this.dragging = true;
      this.dragSamples = [{ x: screenX, y: screenY, t: performance.now() }];
      this.hitEl.classList.add('dragging');
      this.syncInputBusy();
      this.syncInputRegions();
      if (!this.sleeping) {
        const dragAnim = this.pickRandom(this.pet.animations.drag);
        if (dragAnim) this.playVideo(dragAnim, true);
      }
    };

    this.hitEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      clearDragHoldTimer();
      this.pointerDown = true;
      this.dragging = false;
      this.pointerStartX = e.screenX;
      this.pointerStartY = e.screenY;
      this.dragOffsetX = e.screenX - this.boxX;
      this.dragOffsetY = e.screenY - this.boxY;
      this.dragSamples = [];
      this.hitEl.setPointerCapture(e.pointerId);
      this.syncInputBusy();
      this.syncInputRegions();
      this.dragHoldTimer = window.setTimeout(() => {
        this.dragHoldTimer = null;
        if (this.pointerDown && !this.dragging) {
          enterDragging(this.pointerStartX, this.pointerStartY);
        }
      }, DRAG_HOLD_MS);
    });

    this.hitEl.addEventListener('pointermove', (e) => {
      if (!this.pointerDown) return;
      if (!this.dragging) {
        if (Math.hypot(e.screenX - this.pointerStartX, e.screenY - this.pointerStartY) < DRAG_DISTANCE_PX) {
          return;
        }
        enterDragging(e.screenX, e.screenY);
      }
      this.boxX = e.screenX - this.dragOffsetX;
      this.boxY = e.screenY - this.dragOffsetY;
      const now = performance.now();
      this.dragSamples.push({ x: e.screenX, y: e.screenY, t: now });
      while (this.dragSamples.length > 6 || (this.dragSamples.length > 2 && now - this.dragSamples[0].t > 100)) {
        this.dragSamples.shift();
      }
      this.layoutStage();
    });

    const endDrag = () => {
      if (!this.pointerDown) return;
      clearDragHoldTimer();
      this.pointerDown = false;

      if (!this.dragging) {
        this.syncInputBusy();
        this.syncInputRegions();
        // 纯点击：睡着就叫醒，醒着就播放点击回应
        if (this.sleeping) {
          void this.bridge.setSleep(this.pet.id, false);
          return;
        }
        this.playClickSound();
        this.pulseSquash(1.16, 0.86);
        const clickAnim = this.pickRandom(this.pet.animations.click);
        if (clickAnim) this.playOnce(clickAnim);
        else this.playIdle();
        return;
      }

      this.dragging = false;
      this.hitEl.classList.remove('dragging');
      this.syncInputBusy();
      this.syncInputRegions();
      if (!this.sleeping) this.playIdle();

      // 计算甩抛初速度（松手前若已停稳超过阈值则不再误甩）
      this.vx = 0;
      this.vy = 0;
      const now = performance.now();
      const samples = this.dragSamples;
      if (samples.length >= 2) {
        const last = samples[samples.length - 1];
        if (now - last.t <= THROW_STALE_MS) {
          const first = samples[0];
          const dt = Math.max(0.016, (last.t - first.t) / 1000);
          const mult = this.config.physics.throwPower;
          const maxSpeed = 3600;
          const rawVx = ((last.x - first.x) / dt) * mult;
          const rawVy = ((last.y - first.y) / dt) * mult;
          const mag = Math.hypot(rawVx, rawVy);
          const scale = mag > maxSpeed ? maxSpeed / mag : 1;
          this.vx = rawVx * scale;
          this.vy = rawVy * scale;
        }
      }
      this.activeArea = pickAreaForPoint(this.geo.areas, this.boxX + this.stageW / 2, this.boxY + this.stageH / 2);
      if (Math.hypot(this.vx, this.vy) > THROW_MIN_SPEED) {
        this.ensureFrameLoop();
      } else {
        this.stopThrow();
        const confine = this.config.confineToScreen ? this.activeArea : undefined;
        const clamped = clampBoxToAreas(this.geo, this.boxX, this.boxY, this.stageW, this.stageH, confine, this.bodyInsets);
        this.boxX = clamped.x;
        this.boxY = clamped.y;
        this.activeArea = clamped.area;
        this.layoutStage();
      }
    };

    this.hitEl.addEventListener('pointerup', endDrag);
    this.hitEl.addEventListener('pointercancel', endDrag);

    // 拖拽图片到宠物身上直接带着图开对话弹窗
    this.hitEl.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    this.hitEl.addEventListener('drop', (e) => {
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (file && file.type.startsWith('image/')) {
        if (this.chatMount) void this.chatMount.setImageFile(file);
        else this.openQuickChat(file);
      }
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (!this.hoverBody || e.repeat) return;
      const active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || (active as HTMLElement).isContentEditable)) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 't') {
        e.preventDefault();
        this.openQuickChat();
      } else if (key === 'd') {
        e.preventDefault();
        this.toggleTodo();
      } else if (key === 'n') {
        e.preventDefault();
        this.toggleNote();
      } else if (key === 'z' && this.pet.animations.sleep.length > 0) {
        e.preventDefault();
        void this.bridge.setSleep(this.pet.id, !this.sleeping);
      } else if (key === 'm') {
        e.preventDefault();
        if (!this.chatMount) this.openQuickChat();
        this.chatMount?.startHear();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'm') {
        this.chatMount?.stopHear();
      }
    };
    const onPaste = (e: ClipboardEvent) => {
      if (!this.hoverBody) return;
      const active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || (active as HTMLElement).isContentEditable)) {
        return;
      }
      const file = firstImageFromClipboard(e.clipboardData);
      if (!file) return;
      e.preventDefault();
      if (this.chatMount) void this.chatMount.setImageFile(file);
      else this.openQuickChat(file);
    };

    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        this.bridge.requestKeyboardFocus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('paste', onPaste);
    window.addEventListener('focusin', onFocusIn);
    this.unsubs.push(
      () => window.removeEventListener('keydown', onKeyDown),
      () => window.removeEventListener('keyup', onKeyUp),
      () => window.removeEventListener('paste', onPaste),
      () => window.removeEventListener('focusin', onFocusIn),
    );

    this.unsubs.push(
      this.bridge.onPointerLeft(() => {
        this.hoverBody = false;
      }),
      this.bridge.onFlightStates((states) => {
        this.peers = states || {};
      }),
      this.bridge.onPetHit((payload) => {
        this.stopMove();
        this.vx = payload.vx;
        this.vy = payload.vy;
        this.ensureFrameLoop();
        if (payload.impact && !this.sleeping) {
          const colAnim = this.pickRandom(this.pet.animations.collide);
          if (colAnim) this.playOnce(colAnim);
        }
      }),
    );
  }

  public dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    if (this.roamTimer !== null) clearTimeout(this.roamTimer);
    if (this.dragHoldTimer !== null) clearTimeout(this.dragHoldTimer);
    this.clearBubbleTimer();
    this.clearVideoBlobCache();
    this.closeMenu();
    this.chatMount?.close();
    this.closeTodo();
    this.closeNote();
    for (const fn of this.unsubs.splice(0)) fn();
    this.stageEl.remove();
  }
}
