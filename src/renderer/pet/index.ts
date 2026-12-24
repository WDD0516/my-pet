/**
 * 桌宠透明窗前端入口：注入样式、通过 IPC 读取首帧数据、启动 PetSprite 并监听实时推送。
 * @module my-pet/renderer/pet/index
 */
import { builtinAssetUrl, FONT_FAMILY_CSS_VAR, PET_ALPHA_FIX_ENABLED } from '../../shared/constants.ts';
import { fontStackOf, resolveFontPx } from '../../shared/fonts.ts';
import { MENU_CSS } from '../../shared/menu.ts';
import { setVoiceConfig } from '../../shared/voice.ts';
import { getPetBridge } from './bridge.ts';
import { PetSprite } from './sprite.ts';
import { parseInitialViewport } from './viewport.ts';

function injectAssetsCss(): void {
  const style = document.createElement('style');
  style.textContent = [
    `@font-face{font-family:"ZCOOL KuaiLe";src:url("${builtinAssetUrl('fonts/ZCOOLKuaiLe-Regular.ttf')}") format("truetype");font-display:swap;font-weight:400}`,
    MENU_CSS,
  ].join('\n');
  document.head.appendChild(style);
}

async function boot(): Promise<void> {
  if (PET_ALPHA_FIX_ENABLED) {
    document.documentElement.classList.add('pet-alpha-fix');
  }
  injectAssetsCss();

  const bridge = getPetBridge();
  const root = document.getElementById('pet-root');
  if (!root) return;

  const { petId, viewport } = parseInitialViewport();
  if (!petId) return;

  const data = await bridge.getBootData(petId);
  if (!data.pet) {
    window.close();
    return;
  }

  const applyGlobalStyles = (cfg: typeof data.config, petSize: number) => {
    const bubblePx = resolveFontPx(cfg.font, petSize).bubble;
    document.documentElement.style.setProperty(FONT_FAMILY_CSS_VAR, fontStackOf(cfg.font.family));
    document.documentElement.style.setProperty('--my-pet-font-size', `${bubblePx}px`);
    document.documentElement.style.setProperty('--f', `${bubblePx}px`);
    setVoiceConfig(cfg.voiceName, cfg.voiceVolume);
  };
  applyGlobalStyles(data.config, data.pet.size);

  const sprite = new PetSprite({
    bridge,
    root,
    config: data.config,
    pet: data.pet,
    geo: viewport.geo,
    scale: viewport.scale,
    sleeping: data.sleeping,
  });

  bridge.onDisplays((geo) => sprite.updateGeometry(geo));
  bridge.onSay((ev) => {
    if (ev.petId === petId) sprite.showSayBubble(ev);
  });
  bridge.onSleep((ev) => {
    if (ev.petId === petId) sprite.handleSleepEvent(ev);
  });
  bridge.onEnv((ev) => {
    if (ev.petId === petId) sprite.showEnvironmentBubble(ev.env);
  });
  bridge.onConfigChanged(() => {
    void bridge.getBootData(petId).then((next) => {
      if (!next.pet || !next.pet.visible) {
        sprite.dispose();
        window.close();
        return;
      }
      applyGlobalStyles(next.config, next.pet.size);
      sprite.updateConfig(next.config, next.pet);
    });
  });
}

void boot();
