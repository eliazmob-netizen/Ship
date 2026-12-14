import { SunsetStyleId } from './types';

export interface SolarPosition {
  elevationDeg: number;
  azimuthDeg: number;
  hour: number;
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function getDayOfYear(date: Date): number {
  const start = new Date(date.getFullYear(), 0, 0);
  const diff = date.getTime() - start.getTime();
  return Math.floor(diff / 86400000);
}

/**
 * Computes physically accurate solar elevation and azimuth for a given local hour (0..24)
 * and observer latitude, clamped to realistic scenic twilight bounds (-6 deg .. +75 deg).
 */
export function computeSolarPosition(
  hour: number,
  latitudeDeg = 48.0,
  date: Date = new Date(),
): SolarPosition {
  const normalizedHour = ((hour % 24) + 24) % 24;
  const doy = getDayOfYear(date);

  // Solar declination approximation
  const declRad = 23.44 * DEG_TO_RAD * Math.sin(((2 * Math.PI) / 365) * (doy - 81));
  const latRad = Math.max(-62, Math.min(62, latitudeDeg)) * DEG_TO_RAD;

  // Solar hour angle: 12:00 = solar noon (0 deg)
  const hourAngleRad = (normalizedHour - 12.0) * 15.0 * DEG_TO_RAD;

  const sinEl =
    Math.sin(latRad) * Math.sin(declRad) +
    Math.cos(latRad) * Math.cos(declRad) * Math.cos(hourAngleRad);
  const clampedSin = Math.max(-1, Math.min(1, sinEl));
  const elRad = Math.asin(clampedSin);
  const elevationDeg = elRad * RAD_TO_DEG;

  const cosEl = Math.max(Math.cos(elRad), 1e-4);
  const cosAz =
    (Math.sin(declRad) - Math.sin(latRad) * clampedSin) / (Math.cos(latRad) * cosEl);
  let azDeg = Math.acos(Math.max(-1, Math.min(1, cosAz))) * RAD_TO_DEG;
  if (hourAngleRad > 0) {
    azDeg = 360 - azDeg;
  }

  return {
    elevationDeg,
    azimuthDeg: azDeg,
    hour: normalizedHour,
  };
}

/**
 * Returns real local wall-clock hour (e.g. 17.75 for 17:45).
 */
export function getLocalClockHour(date: Date = new Date()): number {
  return (
    date.getHours() +
    date.getMinutes() / 60 +
    date.getSeconds() / 3600
  );
}

/**
 * Maps a continuous demo cycle parameter (0..1) into a sunset-focused timelapse:
 * sweeps smoothly from golden late afternoon (sun ~15 deg) through sunset (0 deg)
 * into twilight (-2.8 deg), holding gently near the horizon for dramatic color play.
 */
export function computeDemoSunsetElevation(
  phase01: number,
  latitudeDeg = 46.0,
): SolarPosition {
  const p = ((phase01 % 1) + 1) % 1;
  // Ease slowly through horizon sunset band (p in 0.25..0.85)
  const smooth = p * p * (3 - 2 * p);
  const elevationDeg = 16.0 - smooth * 18.8; // +16 deg -> -2.8 deg

  const hour = 16.4 + smooth * 3.4; // ~16:24 -> ~19:48
  const basePos = computeSolarPosition(hour, latitudeDeg);

  return {
    elevationDeg,
    azimuthDeg: basePos.azimuthDeg,
    hour,
  };
}

export interface DailySunsetConfig {
  styleId: SunsetStyleId;
  elevationDeg: number;
  azimuthDeg: number;
  hour: number;
}

const DAILY_SUNSET_STYLES: SunsetStyleId[] = [
  'amber-gold',
  'crimson-horizon',
  'rose-violet',
  'volcanic-magenta',
  'nordic-copper',
];

function hashDateString(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Generates a deterministic daily sunset configuration from the local calendar date
 * (YYYY-MM-DD) so each day features a fresh random sunset palette, elevation, and glow.
 */
export function getDailySunsetConfig(
  latitudeDeg = 48.0,
  date: Date = new Date(),
): DailySunsetConfig {
  const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;
  const h1 = hashDateString(key);
  const h2 = hashDateString(`${key}-elev`);
  const h3 = hashDateString(`${key}-az`);

  const styleId = DAILY_SUNSET_STYLES[h1 % DAILY_SUNSET_STYLES.length];
  const elevT = (h2 % 1000) / 1000;
  const azT = (h3 % 1000) / 1000;

  // Golden low-sun elevation band (+1.1° .. +6.8° above the clouds)
  const elevationDeg = 1.1 + elevT * 5.7;
  const hour = 17.6 + (1.0 - elevT) * 1.65;
  const solar = computeSolarPosition(hour, latitudeDeg, date);
  const azimuthDeg = (solar.azimuthDeg + (azT - 0.5) * 28.0 + 360) % 360;

  return {
    styleId,
    elevationDeg,
    azimuthDeg,
    hour,
  };
}

/**
 * Finds the afternoon solar time (12:00..21:00) whose sun elevation matches targetElevationDeg
 * at the given latitude and date. If solar noon max elevation is already below targetElevationDeg,
 * returns solar noon (12:00) with the target elevation clamped cleanly.
 */
export function findSolarTimeForElevation(
  targetElevationDeg: number,
  latitudeDeg = 48.0,
  date: Date = new Date(),
): SolarPosition {
  const noonPos = computeSolarPosition(12.0, latitudeDeg, date);
  if (noonPos.elevationDeg <= targetElevationDeg) {
    return {
      elevationDeg: targetElevationDeg,
      azimuthDeg: noonPos.azimuthDeg,
      hour: 12.0,
    };
  }

  let lo = 12.0;
  let hi = 21.0;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) * 0.5;
    const pos = computeSolarPosition(mid, latitudeDeg, date);
    if (pos.elevationDeg > targetElevationDeg) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const bestHour = (lo + hi) * 0.5;
  const solved = computeSolarPosition(bestHour, latitudeDeg, date);
  return {
    elevationDeg: targetElevationDeg,
    azimuthDeg: solved.azimuthDeg,
    hour: solved.hour,
  };
}

export function formatSolarHour(hour: number): string {
  const norm = ((hour % 24) + 24) % 24;
  const hh = Math.floor(norm);
  const mm = Math.floor((norm - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
