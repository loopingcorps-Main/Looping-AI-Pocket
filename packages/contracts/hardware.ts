export interface GpuDevice {
  vendor: string;
  vendorId: number;
  deviceId: number;
  name: string | null;
  driverVersion: string | null;
  active: boolean | null;
  dedicatedMemoryBytes: number | null;
}

export interface GraphicsSnapshot {
  state: 'pending' | 'detected' | 'unavailable';
  devices: GpuDevice[];
  softwareRendering: boolean | null;
  chromiumVulkan: string | null;
}

export interface NvidiaMetric {
  index: number;
  deviceId: number;
  name: string | null;
  dedicatedMemoryBytes: number | null;
  usedMemoryBytes: number | null;
  utilizationPercent: number | null;
  driverVersion: string | null;
}

export interface NvidiaSnapshot {
  state: 'not-applicable' | 'disabled' | 'pending' | 'measured' | 'unavailable';
  sampledAt: string | null;
  devices: NvidiaMetric[];
}

export interface HardwareSnapshot {
  sampledAt: string;
  platform: string;
  architecture: string;
  machine: string | null;
  cpu: {
    model: string | null;
    logicalCores: number | null;
    availableParallelism: number | null;
    utilizationPercent: number | null;
    intervalMs: number | null;
  };
  memory: { totalBytes: number | null; freeBytes: number | null };
  graphics: GraphicsSnapshot;
  nvidia: NvidiaSnapshot;
  applicationWorkingSetBytes: number | null;
}

export type BackendId = 'CPU' | 'CUDA' | 'Vulkan' | 'Metal';
export const PERFORMANCE_PROFILES = ['automatic', 'cpu-only', 'balanced', 'maximum-gpu', 'low-memory'] as const;
export type PerformanceProfile = typeof PERFORMANCE_PROFILES[number];
export function isPerformanceProfile(value: unknown): value is PerformanceProfile {
  return PERFORMANCE_PROFILES.some(profile => profile === value);
}
export interface BackendAssessment {
  name: BackendId;
  state: 'candidate' | 'unavailable' | 'unknown';
  detail: string;
}

export interface InferenceRecommendation {
  profile: PerformanceProfile;
  effectiveProfile: Exclude<PerformanceProfile, 'automatic'>;
  preferredBackend: BackendId;
  threads: number | null;
  contextTokens: number;
  gpuLayers: 0 | null;
  gpuOffload: 'none' | 'balanced' | 'maximum';
  estimatedMemoryBudgetBytes: number | null;
  estimatedGpuBudgetBytes: number | null;
}

export interface EngineAssessment {
  name: string;
  availability: 'File detected · validation pending' | 'Portable binary not found' | 'Portable path unavailable';
  relativeExecutable: string;
  adapterIntegrated: false;
  role: 'Primary engine' | 'Optional evaluation';
}
