import type { Preferences } from '../contracts/pocket.ts';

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

export function parseSettings(input: unknown): Pick<Preferences, 'theme' | 'diagnostics' | 'language'> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid settings');
  const value = input as Record<string, unknown>;
  if (Object.keys(value).some(key => !['theme', 'diagnostics', 'language'].includes(key)) ||
      (value.theme !== 'dark' && value.theme !== 'light') ||
      typeof value.diagnostics !== 'boolean' ||
      (value.language !== undefined && value.language !== 'en' && value.language !== 'fr')) throw new Error('Invalid settings');
  return { theme: value.theme, diagnostics: value.diagnostics, ...(value.language === undefined ? {} : { language: value.language }) };
}
