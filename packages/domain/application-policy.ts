import {validCompanion,validCompanionAlive} from '../contracts/companion.ts';
import type { EditablePreferences } from '../contracts/pocket.ts';
import { isPerformanceProfile } from '../contracts/hardware.ts';

const ASSETS = new Set(['/index.html', '/renderer.js', '/renderer.css']);
export function localAsset(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'pocket:' || parsed.hostname !== 'app' || parsed.port ||
        parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    return ASSETS.has(parsed.pathname) ? parsed.pathname : null;
  } catch { return null; }
}

export function authorizeRequest(expectedSender: unknown, sender: unknown,
  expectedFrame: unknown, frame: unknown, url: string | undefined, closing: boolean): void {
  if (!expectedSender || sender !== expectedSender || !expectedFrame || frame !== expectedFrame ||
      url !== 'pocket://app/index.html' || closing) throw new Error('Unauthorized application request');
}

export function parseSettings(input: unknown): EditablePreferences {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid settings');
  const value = input as Record<string, unknown>;
  if (Object.keys(value).some(key => !['theme', 'diagnostics', 'language', 'performanceProfile', 'nvidiaMonitoring', 'companion','companionAlive'].includes(key)) ||
      (value.theme !== 'dark' && value.theme !== 'light') ||
      typeof value.diagnostics !== 'boolean' ||
      (value.language !== undefined && value.language !== 'en' && value.language !== 'fr') ||
      (value.performanceProfile !== undefined && !isPerformanceProfile(value.performanceProfile)) ||
      (value.nvidiaMonitoring !== undefined && typeof value.nvidiaMonitoring !== 'boolean')) throw new Error('Invalid settings');
  return { theme: value.theme, diagnostics: value.diagnostics,
    ...(value.language === undefined ? {} : { language: value.language }),
    ...(value.performanceProfile === undefined ? {} : { performanceProfile: value.performanceProfile }),
    ...(value.companion===undefined?{}:{companion:validCompanion(value.companion)}),
    ...(value.companionAlive===undefined?{}:{companionAlive:validCompanionAlive(value.companionAlive)}),
    ...(value.nvidiaMonitoring === undefined ? {} : { nvidiaMonitoring: value.nvidiaMonitoring }) };
}
