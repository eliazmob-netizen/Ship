import * as THREE from 'three';
import { ResolvedShipQuality, ShipQualityMode } from './types';

export interface DevicePerformanceProfile {
  tier: ResolvedShipQuality;
  reason: string;
  isSoftwareGl: boolean;
  isMobile: boolean;
  maxAnisotropy: number;
}

export function detectHardwareShipQuality(
  renderer: THREE.WebGLRenderer,
  isSoftwareGl: boolean,
): DevicePerformanceProfile {
  const maxAnisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 16);
  const isMobile =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 768);

  if (isSoftwareGl) {
    return {
      tier: 'low',
      reason: 'Программный рендер',
      isSoftwareGl: true,
      isMobile,
      maxAnisotropy: 1,
    };
  }

  let gpuName = '';
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      gpuName = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
    }
  } catch {
    gpuName = '';
  }

  const cores =
    typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  const memGb =
    typeof navigator !== 'undefined'
      ? ((navigator as { deviceMemory?: number }).deviceMemory ?? 8)
      : 8;
  const maxTexSize = renderer.capabilities.maxTextureSize || 4096;

  let score = 0;

  // GPU classification
  if (
    /RTX\s*(20|30|40|50)|GTX\s*(10[678]0|16[56]0)|Radeon\s*RX\s*[56789]|Apple\s*M[1-9]\s*(Pro|Max|Ultra)|Apple\s*M[3-9]|Radeon\s*Pro|Quadro\s*RTX/i.test(
      gpuName,
    )
  ) {
    score += 4;
  } else if (
    /Apple\s*(M1|M2|GPU)|Iris\s*Xe|Radeon\s*Graphics|GTX\s*1050|MX[345]50|Adreno\s*\(TM\)\s*7/i.test(
      gpuName,
    )
  ) {
    score += 2;
  } else if (
    /Adreno\s*\(TM\)\s*[345]|Mali-G5|Mali-T|PowerVR|UHD\s*Graphics\s*6|HD\s*Graphics\s*[45]/i.test(
      gpuName,
    )
  ) {
    score -= 2;
  } else {
    score += 1;
  }

  if (cores >= 8) score += 2;
  else if (cores >= 4) score += 1;
  else if (cores <= 2) score -= 2;

  if (memGb >= 8) score += 1;
  else if (memGb <= 2) score -= 2;

  if (maxTexSize >= 16384) score += 1;
  else if (maxTexSize <= 4096) score -= 1;

  if (isMobile) score -= 2;

  let tier: ResolvedShipQuality = 'medium';
  let reason = 'Сбалансированный GPU';
  if (score >= 4) {
    tier = 'high';
    reason = 'Мощный GPU';
  } else if (score <= 0) {
    tier = 'low';
    reason = isMobile ? 'Мобильное устройство' : 'Экономия ресурсов';
  }

  return {
    tier,
    reason,
    isSoftwareGl: false,
    isMobile,
    maxAnisotropy,
  };
}

export function resolveShipQualityMode(
  mode: ShipQualityMode,
  autoTier: ResolvedShipQuality,
): ResolvedShipQuality {
  return mode === 'auto' ? autoTier : mode;
}
