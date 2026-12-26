import { configGet, configSet } from '../db/indexedDB';

const WELCOME_CONFIG_KEY = 'welcomeSeen';

export async function hasSeenWelcome(): Promise<boolean> {
  const val = await configGet(WELCOME_CONFIG_KEY);
  return val === 'true';
}

export async function markWelcomeSeen(): Promise<void> {
  await configSet(WELCOME_CONFIG_KEY, 'true');
}
