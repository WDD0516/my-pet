/**
 * 对话输入弹窗的挂载与生命周期：定位、关闭、发送。
 * 两端共用同一份实现；它只经注入的 baseUrl/surface 说话，不读配置、不读写记忆。
 * 回复不经响应回传展示：POST 的响应里也有正文，但本组件不用它——回复统一从 /state 的
 * pets.<id>.say 走气泡展示，onSent 只用来催促调用方取一拍。
 * @module my-pet/shared/chat/dialog
 */
import { createChatDom } from './dom.ts';
import { createCompositionWatch, decideEnter } from './enter.ts';
import type { EncodedImage } from './encode.ts';
import { chatDialogBounds, chatDialogPosition, type ChatAnchor, type ChatClampRect } from './layout.ts';
import { sendChat, type ChatAttachment } from './send.ts';
import { injectChatCss } from './styles.ts';

/** 对话弹窗挂载句柄。 */
export interface ChatDialogMount {
  /** 根元素（document.body 下） */
  el: HTMLElement;
  /** 关闭并清理（幂等） */
  close: () => void;
  /** 原生窗口移动或工作区变化后重算边界与锚点。 */
  refreshLayout: () => void;
  /** 开录：快捷键「按住说话」按下时用（麦克风已在录、环境不支持时无动作）。 */
  startHear: () => void;
  /** 收尾：快捷键松开时用（没在录时无动作）。 */
  stopHear: () => void;
  /** 此刻是否真的在采集。 */
  isHearing: () => boolean;
  /** 放进一张已编码的图（截图快捷键在弹窗已开时走这条）；返回是否收下。 */
  setEncoded: (encoded: EncodedImage) => boolean;
  /** 放进一张图片文件（粘贴、拖拽在弹窗已开时走这条）；类型不接受或编码失败时返回 false。 */
  setImageFile: (file: File) => Promise<boolean>;
  /** 在弹窗里显示一条临时提示（截图失败这类原因，超时自动收起）。 */
  flash: (text: string) => void;
}

/** 发送接线需要的元素与回调。 */
interface SendBinding {
  readonly input: HTMLTextAreaElement;
  readonly err: HTMLElement;
  readonly petId: string;
  readonly isClosed: () => boolean;
  /** 发送成功（弹窗尚未关闭）。 */
  readonly onOk: () => void;
  /** 待发送的图片；没有就发纯文本。 */
  readonly attachment: () => ChatAttachment | undefined;
  /** 是否还在压缩图片：是的话先提示，别发出去把图丢掉。 */
  readonly isEncoding: () => boolean;
  readonly validateLength: () => boolean;
  /** 非错误提示（"图片还在处理"这类）。 */
  readonly notify: (text: string) => void;
}

/** 点弹窗外、窗口失焦或按 Esc 关闭；返回解绑函数。 */
function bindDismiss(
  root: HTMLElement,
  isClosed: () => boolean,
  onDismiss: () => void,
  shouldIgnoreBlur?: () => boolean,
): () => void {
  const openedAt = performance.now();
  const onPointerDown = (e: MouseEvent): void => {
    if (isClosed() || root.contains(e.target as Node)) return;
    onDismiss();
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') onDismiss();
  };
  const onBlur = (): void => {
    if (isClosed() || performance.now() - openedAt < 120 || shouldIgnoreBlur?.()) return;
    onDismiss();
  };
  document.addEventListener('mousedown', onPointerDown, true);
  document.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('blur', onBlur);
  return () => {
    document.removeEventListener('mousedown', onPointerDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('blur', onBlur);
  };
}

/** 回车发送：成功后回调、失败把原因写进 err 行，不伪造回复。 */
function bindSend(binding: SendBinding): void {
  let sending = false;
  const doSend = (): void => {
    if (binding.isClosed() || sending) return;
    if (binding.isEncoding()) {
      binding.notify('图片还在处理，稍等一下');
      return;
    }
    const text = binding.input.value.trim();
    if (!text || !binding.validateLength()) return;
    binding.err.style.display = 'none';
    sending = true;
    binding.input.disabled = true;
    sendChat(binding.petId, text, binding.attachment())
      .then((state) => {
        if (state.ok) binding.onOk();
        else {
          binding.err.textContent = '对话失败：' + (state.message ?? state.reason);
          binding.err.style.display = 'block';
        }
      })
      .catch((e) => {
        binding.err.textContent = '对话异常：' + String(e && e.message ? e.message : e);
        binding.err.style.display = 'block';
      })
      .finally(() => {
        sending = false;
        binding.input.disabled = false;
        if (!binding.isClosed()) binding.input.focus();
      });
  };
  // 回车要让开输入法：组合中的回车是上屏键，长按重复的回车只该被吞掉、不该插换行
  const ime = createCompositionWatch();
  binding.input.addEventListener('compositionstart', ime.start);
  binding.input.addEventListener('compositionend', () => ime.end(performance.now()));
  binding.input.addEventListener('keydown', (e) => {
    const action = decideEnter(e, ime, performance.now());
    if (action === 'ignore') return;
    e.preventDefault();
    if (action === 'send') doSend();
  });
}

/**
 * 由对话地址推导识别地址：两端传进来的都是 `.../chat`，去掉尾段换成 `/voice/hear`。
 *
 * @param baseUrl - 已含挂载前缀的对话地址。
 * @returns 同前缀下的识别地址。
 */
/** 挂载对话弹窗的入参。 */
export interface ChatDialogOptions {
  petId: string;
  x?: number;
  y?: number;
  getAnchor?: () => ChatAnchor;
  onSent?: () => void;
  onClose?: () => void;
  /** 点击「展开聊天窗」回调：打开应用内原生聊天窗。 */
  onOpenFullChat?: () => void;
  clamp?: ChatClampRect | (() => ChatClampRect | null);
  onPlace?: () => void;
  initialImage?: File;
  initialEncoded?: EncodedImage;
  capture?: () => Promise<EncodedImage>;
}

export function mountChatDialog(opts: ChatDialogOptions): ChatDialogMount {
  injectChatCss();
  const { petId, x = 4, y = 4, onSent, onClose, onOpenFullChat, clamp } = opts;
  const dom = createChatDom({ capture: opts.capture, hearUrl: 'ipc://voice/hear' });
  const { root, input, err } = dom;
  if (onOpenFullChat) {
    const expandBtn = document.createElement('button');
    expandBtn.type = 'button';
    expandBtn.title = '展开独立聊天窗';
    expandBtn.textContent = '↗ 聊天窗';
    expandBtn.style.cssText =
      'position:absolute;top:-24px;right:4px;font-size:11px;padding:2px 7px;border-radius:10px;border:1px solid rgba(15,23,42,0.14);background:rgba(255,255,255,0.95);color:#2563eb;cursor:pointer;box-shadow:0 2px 6px rgba(15,23,42,0.08);';
    expandBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      close();
      onOpenFullChat();
    });
    root.appendChild(expandBtn);
  }

  let bounds: ChatClampRect;
  const place = (): void => {
    const anchor = opts.getAnchor?.() ?? { x, y };
    const { width, height } = root.getBoundingClientRect();
    const pos = chatDialogPosition(bounds, anchor, width, height);
    root.style.left = pos.x + 'px';
    root.style.top = pos.y + 'px';
    opts.onPlace?.();
  };
  const refreshLayout = (): void => {
    bounds = chatDialogBounds(typeof clamp === 'function' ? clamp() : clamp, window.innerWidth, window.innerHeight);
    const maxWidth = `min(80vw, ${bounds.w}px)`;
    if (root.style.maxWidth !== maxWidth || root.style.maxHeight !== bounds.h + 'px') {
      root.style.maxWidth = maxWidth;
      root.style.maxHeight = bounds.h + 'px';
      dom.resizeInput();
    }
    place();
  };
  // 换行、附图和提示都会改变弹窗尺寸；先让 CSS 限制尺寸，再按新矩形重摆。
  const observer = new ResizeObserver(place);

  let closed = false;
  let unbindDismiss = (): void => {};
  const close = (): void => {
    if (closed) return;
    closed = true;
    observer.disconnect();
    window.removeEventListener('resize', refreshLayout);
    unbindDismiss();
    dom.dispose();
    dom.clearAttach();
    root.remove();
    if (onClose) onClose();
  };
  unbindDismiss = bindDismiss(root, () => closed, close, () => dom.isPickingFile() || dom.isHearing());
  bindSend({
    input,
    err,
    petId,
    isClosed: () => closed,
    onOk: () => {
      close();
      if (onSent) onSent();
    },
    attachment: () => dom.getAttachment(),
    isEncoding: () => dom.isEncoding(),
    validateLength: dom.validateLength,
    notify: (text) => dom.flash(text),
  });
  // 截屏按钮的接线在 dom 里（依赖注入的 capture），这里只负责发送与关闭

  refreshLayout();
  observer.observe(root);
  window.addEventListener('resize', refreshLayout);
  if (opts.initialImage) void dom.setImageFile(opts.initialImage);
  if (opts.initialEncoded) dom.setEncoded(opts.initialEncoded);
  input.focus();
  return {
    el: root,
    close,
    refreshLayout,
    startHear: dom.startHear,
    stopHear: dom.stopHear,
    isHearing: dom.isHearing,
    setEncoded: dom.setEncoded,
    setImageFile: dom.setImageFile,
    flash: dom.flash,
  };
}
