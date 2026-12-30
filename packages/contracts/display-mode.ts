export type PocketDisplayMode = 'companion' | 'workspace';

// Display preference is intentionally not an authentication or permission grant.
export function launchDisplayMode(args: readonly string[]): PocketDisplayMode {
  // Owner chose the supported portable workspace; no launch flag enables the unaccepted overlay.
  void args;
  return 'workspace';
}
