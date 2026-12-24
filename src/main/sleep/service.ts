/**
 * 宠物睡觉状态管理与周期说梦话调度。
 * @module my-pet/main/sleep/service
 */
import type { ResolvedPet } from '../../shared/types.ts';

export interface SleepService {
  isSleeping(petId: string): boolean;
  listSleeping(): string[];
  setSleep(pet: ResolvedPet, sleeping: boolean): { changed: boolean; sleeping: boolean; text?: string };
  clear(petId: string): void;
}

function pickRandom(pool: string[]): string | undefined {
  if (!pool.length) return undefined;
  return pool[Math.floor(Math.random() * pool.length)];
}

export function createSleepService(): SleepService {
  const sleepingSet = new Set<string>();

  return {
    isSleeping: (petId) => sleepingSet.has(petId),
    listSleeping: () => [...sleepingSet],
    setSleep(pet, sleeping) {
      const prev = sleepingSet.has(pet.id);
      if (prev === sleeping) return { changed: false, sleeping };
      if (sleeping) {
        sleepingSet.add(pet.id);
        return { changed: true, sleeping: true, text: pickRandom(pet.sleepStartTexts) };
      }
      sleepingSet.delete(pet.id);
      return { changed: true, sleeping: false, text: pickRandom(pet.sleepEndTexts) };
    },
    clear: (petId) => {
      sleepingSet.delete(petId);
    },
  };
}
