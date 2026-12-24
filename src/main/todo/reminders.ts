/**
 * 待办到期提醒调度器：每分钟扫描待办清单，触发桌面宠物气泡提醒与系统原生通知。
 * @module my-pet/main/todo/reminders
 */
import { pickReminder, reminderText } from './policy.ts';
import type { TodoStore } from './store.ts';
import type { ConfigService } from '../config/service.ts';
import type { SleepService } from '../sleep/service.ts';
import type { LoggerLike } from '../logger.ts';

const CHECK_INTERVAL_MS = 60_000;

export function startTodoReminderLoop(deps: {
  todoStore: TodoStore;
  configService: ConfigService;
  sleepService: SleepService;
  onRemind: (opts: { petId: string; text: string; speak: boolean }) => void;
  onSystemNotify?: (title: string, body: string) => void;
  log: LoggerLike;
}): () => void {
  const { todoStore, configService, sleepService, onRemind, onSystemNotify, log } = deps;

  async function tick(): Promise<void> {
    try {
      const pets = configService.getVisiblePets().filter((p) => !sleepService.isSleeping(p.id));
      const nowMs = Date.now();
      const todos = await todoStore.list();
      const chosen = pickReminder(todos, nowMs);
      if (!chosen) return;
      const text = reminderText(chosen.todo, nowMs);
      await todoStore.markReminded(chosen.todo.id, nowMs);

      const cfg = configService.getConfig();
      const speak = cfg.voiceEnabled && cfg.voiceTodoEnabled;
      if (pets.length > 0) {
        onRemind({ petId: pets[0].id, text, speak });
      }
      onSystemNotify?.('待办提醒', text);
    } catch (error) {
      log.warn?.(`待办提醒巡检失败: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const timer = setInterval(() => void tick(), CHECK_INTERVAL_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
