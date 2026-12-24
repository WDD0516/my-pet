/**
 * 桌宠窗口 Preload 桥的类型声明与读取封装。
 * @module my-pet/renderer/pet/bridge
 */
import type {
  EnvironmentSnapshot,
  PetSayEvent,
  PetSleepEvent,
} from '../../shared/types.ts';
import type { PetBootData, ScreenCaptureResult } from '../../main/ipc/channels.ts';
import type { DeskGeometry } from '../../main/windows/geometry.ts';

export interface PetFlightPeer {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  bottomPad: number;
}

export interface PetBridgeApi {
  setBounds(
    x: number,
    y: number,
    width: number,
    height: number,
    boxX: number,
    boxY: number,
    size: number,
    bottomPad: number,
    vx: number,
    vy: number,
    marginL: number,
    marginT: number,
  ): void;
  setInteractive(interactive: boolean): void;
  setInputBusy(busy: boolean): void;
  setInputRegions(input: { dragging: boolean; rects: Array<{ x: number; y: number; width: number; height: number }> }): void;
  requestKeyboardFocus(): void;
  reportCollide(targetId: string, vx: number, vy: number, impact: boolean): void;
  onFlightStates(cb: (states: Record<string, PetFlightPeer>) => void): () => void;
  onPetHit(cb: (payload: { vx: number; vy: number; impact: boolean }) => void): () => void;
  onDisplays(cb: (geo: DeskGeometry) => void): () => void;
  onPointerLeft(cb: () => void): () => void;

  openChat(petId?: string): Promise<unknown>;
  openSettings(tab?: string): Promise<unknown>;
  captureScreen(): Promise<ScreenCaptureResult | null>;

  getBootData(petId: string): Promise<PetBootData>;
  triggerWhisper(petId: string, memeKey?: string): Promise<unknown>;
  queryEnvironment(petId: string, fresh?: boolean): Promise<{ ok: boolean; env: EnvironmentSnapshot }>;
  setSleep(petId: string, sleeping: boolean): Promise<unknown>;
  setVisible(petId: string, visible: boolean): Promise<unknown>;

  onSay(cb: (event: PetSayEvent) => void): () => void;
  onSleep(cb: (event: PetSleepEvent) => void): () => void;
  onEnv(cb: (event: { petId: string; env: EnvironmentSnapshot }) => void): () => void;
  onConfigChanged(cb: () => void): () => void;
}

export function getPetBridge(): PetBridgeApi {
  return (window as unknown as { petBridge: PetBridgeApi }).petBridge;
}
