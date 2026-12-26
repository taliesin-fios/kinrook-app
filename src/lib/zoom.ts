import { configGet, configSet } from '../db/indexedDB';

export const ZOOM_CONFIG_KEY = 'uiZoom';
export const DEFAULT_ZOOM = 1.0;
export const ZOOM_OPTIONS = [
  { label: '70%', value: 0.7 },
  { label: '80%', value: 0.8 },
  { label: '90%', value: 0.9 },
  { label: '100%', value: 1.0 },
];

export function applyZoom(zoom: number) {
  document.documentElement.style.zoom = String(zoom);
}

export async function loadAndApplyZoom(): Promise<number> {
  const saved = await configGet(ZOOM_CONFIG_KEY);
  const zoom = saved ? parseFloat(saved) : DEFAULT_ZOOM;
  applyZoom(zoom);
  return zoom;
}

export async function saveZoom(zoom: number): Promise<void> {
  applyZoom(zoom);
  await configSet(ZOOM_CONFIG_KEY, String(zoom));
}
