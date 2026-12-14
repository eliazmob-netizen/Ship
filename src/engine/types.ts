export type TimeMode =
  | 'august-night'
  | 'auto'
  | 'manual'
  | 'demo'
  | 'noon'
  | 'daily-sunset';

export type SunsetStyleId =
  | 'amber-gold'
  | 'crimson-horizon'
  | 'rose-violet'
  | 'volcanic-magenta'
  | 'nordic-copper';

export type SunsetMode = 'auto' | SunsetStyleId;

export type CameraModeId = 'cruise' | 'skim' | 'stratosphere';

export type FlightDirectionMode = 'celestial' | 'free' | 'sun' | 'moon' | 'cardinal';

export type QualityLevel = 'eco' | 'high' | 'ultra';

export type ShipQualityMode = 'auto' | 'low' | 'medium' | 'high';

export type ResolvedShipQuality = 'low' | 'medium' | 'high';

export type AppViewMode = 'auto' | 'noon' | 'sunset' | 'manual';

export type BuiltinShipId = 'frigate' | 'galleon';

export interface SunsetStyleConfig {
  id: SunsetStyleId;
  label: string;
  swatch: string;
  // Warm direct solar/rim sunset palette (linear HDR multipliers)
  primaryTint: [number, number, number];
  // Secondary twilight bounce / Belt-of-Venus cloud tops
  secondaryTint: [number, number, number];
  // Deep zenith / cool shadow indigo bias
  zenithTint: [number, number, number];
  // Horizon glow color
  horizonTint: [number, number, number];
  // Crepuscular rays & aerosol scatter intensity
  beamIntensity: number;
  aerosolGlow: number;
}

export const SUNSET_STYLES: SunsetStyleConfig[] = [
  {
    id: 'amber-gold',
    label: 'Янтарный',
    swatch: '#F5A623',
    primaryTint: [1.48, 0.84, 0.34],
    secondaryTint: [1.28, 0.68, 0.42],
    zenithTint: [0.16, 0.34, 0.72],
    horizonTint: [1.45, 0.78, 0.28],
    beamIntensity: 1.25,
    aerosolGlow: 1.0,
  },
  {
    id: 'crimson-horizon',
    label: 'Багровый',
    swatch: '#E24A33',
    primaryTint: [1.62, 0.46, 0.22],
    secondaryTint: [1.26, 0.38, 0.44],
    zenithTint: [0.14, 0.20, 0.56],
    horizonTint: [1.58, 0.38, 0.16],
    beamIntensity: 1.38,
    aerosolGlow: 1.32,
  },
  {
    id: 'rose-violet',
    label: 'Розовый',
    swatch: '#E87EA1',
    primaryTint: [1.42, 0.72, 0.74],
    secondaryTint: [1.18, 0.58, 0.88],
    zenithTint: [0.22, 0.28, 0.68],
    horizonTint: [1.38, 0.62, 0.64],
    beamIntensity: 1.12,
    aerosolGlow: 1.05,
  },
  {
    id: 'volcanic-magenta',
    label: 'Маджента',
    swatch: '#C94BB8',
    primaryTint: [1.48, 0.54, 0.82],
    secondaryTint: [1.12, 0.42, 1.05],
    zenithTint: [0.20, 0.18, 0.58],
    horizonTint: [1.44, 0.44, 0.72],
    beamIntensity: 1.45,
    aerosolGlow: 1.38,
  },
  {
    id: 'nordic-copper',
    label: 'Медный',
    swatch: '#D48C66',
    primaryTint: [1.34, 0.78, 0.54],
    secondaryTint: [0.96, 0.76, 0.80],
    zenithTint: [0.14, 0.38, 0.66],
    horizonTint: [1.24, 0.72, 0.48],
    beamIntensity: 1.08,
    aerosolGlow: 0.82,
  },
];

export interface LocalWeatherInfo {
  locationName: string;
  latitude: number;
  longitude: number;
  temperatureC: number;
  humidityPct: number;
  cloudCoverPct: number;
  weatherCode: number;
  weatherSummary: string;
  recommendedSunset: SunsetStyleId;
  isFallback: boolean;
}

export interface CloudSettings {
  timeMode: TimeMode;
  manualHour: number; // 0..24 local solar hour
  sunsetMode: SunsetMode;
  cameraMode: CameraModeId;
  quality: QualityLevel;
  cloudCoverage: number; // 0.05 (few clouds) to 1.0 (full cloud carpet)
  autoEvolve: boolean; // Beyond-horizon planned weather fronts (existing clouds stay rigid)
  cloudDensity: number; // 0.5 to 1.5
  flightSpeed: number; // 0 to 2.5 multiplier
  flightDirection: FlightDirectionMode;
  flightCardinalDeg: number; // 0=N, 90=E, 180=S, 270=W
  lensEffect: number; // 0 (standard rectilinear) to 1 (wide fisheye cloud tunnel)
  lensBend: number; // -1 (arched dome) .. 0 (current neutral bend) .. +1 (deep canyon bowl)
  cameraPitchDeg: number; // -35..+25 vertical tilt angle synced with mouse drag
  shipEnabled: boolean;
  shipSelection: string; // 'frigate' | 'galleon' | 'custom:<id>'
  shipSpeed: number; // 0..2.5 ship motion speed multiplier
  shipSwayAmp: number; // 0..2 lateral broadside sway amplitude
  shipSurgeAmp: number; // 0..2 forward/back surge amplitude
  shipGustRocks: number; // 1..20 number of gentle center rocks before wind gust deflection
  shipModelScale: number; // 0.4..2.2 ship scale multiplier
  shipModelYawDeg: number; // 0, 90, 180, 270 model bow alignment offset
  shipQuality: ShipQualityMode; // 'auto' | 'low' | 'medium' | 'high'
  audioEnabled: boolean;
}

export interface TelemetryData {
  altitudeMeters: number;
  speedKnots: number;
  headingDeg: number;
  fps: number;
  solarTimeFormatted: string;
  sunElevationDeg: number;
  localCoveragePct: number;
  upcomingRegimeLabel: string;
}

export interface CameraModeConfig {
  id: CameraModeId;
  label: string;
  targetAltitude: number;
  targetPitch: number;
  speedMultiplier: number;
}

export const CAMERA_MODES: CameraModeConfig[] = [
  {
    id: 'cruise',
    label: 'Полёт',
    targetAltitude: 4150,
    targetPitch: -0.095,
    speedMultiplier: 1.0,
  },
  {
    id: 'skim',
    label: 'Над пиками',
    targetAltitude: 2750,
    targetPitch: -0.035,
    speedMultiplier: 1.15,
  },
  {
    id: 'stratosphere',
    label: 'Стратосфера',
    targetAltitude: 5800,
    targetPitch: -0.22,
    speedMultiplier: 0.85,
  },
];
