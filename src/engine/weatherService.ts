import { LocalWeatherInfo, SunsetStyleId } from './types';

const TIMEZONE_FALLBACKS: Record<string, { city: string; lat: number; lon: number }> = {
  'Europe/Moscow': { city: 'Москва', lat: 55.75, lon: 37.62 },
  'Europe/Saint_Petersburg': { city: 'Санкт-Петербург', lat: 59.93, lon: 30.33 },
  'Europe/Kaliningrad': { city: 'Калининград', lat: 54.71, lon: 20.51 },
  'Asia/Yekaterinburg': { city: 'Екатеринбург', lat: 56.84, lon: 60.61 },
  'Asia/Novosibirsk': { city: 'Новосибирск', lat: 55.01, lon: 82.93 },
  'Asia/Vladivostok': { city: 'Владивосток', lat: 43.12, lon: 131.89 },
  'Europe/London': { city: 'London', lat: 51.51, lon: -0.13 },
  'Europe/Berlin': { city: 'Berlin', lat: 52.52, lon: 13.41 },
  'Europe/Paris': { city: 'Paris', lat: 48.86, lon: 2.35 },
  'America/New_York': { city: 'New York', lat: 40.71, lon: -74.01 },
  'America/Los_Angeles': { city: 'Los Angeles', lat: 34.05, lon: -118.24 },
  'Asia/Tokyo': { city: 'Tokyo', lat: 35.68, lon: 139.76 },
  'Asia/Singapore': { city: 'Singapore', lat: 1.35, lon: 103.82 },
};

function getTimezoneFallbackLocation(): { city: string; lat: number; lon: number } {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    if (TIMEZONE_FALLBACKS[tz]) {
      return TIMEZONE_FALLBACKS[tz];
    }
    const offsetHours = -new Date().getTimezoneOffset() / 60;
    const city = tz.split('/').pop()?.replace(/_/g, ' ') || 'Локация';
    return {
      city,
      lat: 45.0,
      lon: Math.max(-180, Math.min(180, offsetHours * 15)),
    };
  } catch {
    return { city: 'Москва', lat: 55.75, lon: 37.62 };
  }
}

function describeWeatherCode(code: number): string {
  if (code === 0) return 'Ясно';
  if (code <= 2) return 'Малооблачно';
  if (code === 3) return 'Облачно';
  if (code === 45 || code === 48) return 'Туман / дымка';
  if (code >= 51 && code <= 67) return 'Дождь';
  if (code >= 71 && code <= 77) return 'Снег';
  if (code >= 80 && code <= 82) return 'Ливень';
  if (code >= 95) return 'Гроза';
  return 'Переменная облачность';
}

export function selectSunsetFromWeather(
  weatherCode: number,
  humidityPct: number,
  cloudCoverPct: number,
  temperatureC: number,
): SunsetStyleId {
  // Storm / rain / thick overcast creates intense underlit crimson/scarlet sunsets
  if (weatherCode >= 51 || cloudCoverPct >= 78) {
    return 'crimson-horizon';
  }
  // Mist, fog or tropical high humidity boosts stratospheric magenta/violet scatter
  if (weatherCode === 45 || weatherCode === 48 || humidityPct >= 78) {
    return 'volcanic-magenta';
  }
  // Cold crisp air produces Nordic copper & cool teal horizon gradients
  if (temperatureC <= 6 && humidityPct < 78) {
    return 'nordic-copper';
  }
  // Broken mid/high clouds catch pastel rose & violet Belt-of-Venus reflections
  if (cloudCoverPct >= 34) {
    return 'rose-violet';
  }
  // Clear dry atmosphere gives classic warm molten amber-gold sunsets
  return 'amber-gold';
}

async function fetchWithTimeout(url: string, timeoutMs = 3500): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchLocalWeatherForSunset(): Promise<LocalWeatherInfo> {
  const fallbackLoc = getTimezoneFallbackLocation();
  let locationName = fallbackLoc.city;
  let latitude = fallbackLoc.lat;
  let longitude = fallbackLoc.lon;
  let isFallback = true;

  // Step 1: Resolve approximate user location via GeoJS (HTTPS + CORS, no API key)
  try {
    const geoRes = await fetchWithTimeout('https://get.geojs.io/v1/ip/geo.json', 2800);
    if (geoRes.ok) {
      const geo = (await geoRes.json()) as {
        city?: string;
        region?: string;
        latitude?: string;
        longitude?: string;
      };
      const latNum = Number(geo.latitude);
      const lonNum = Number(geo.longitude);
      if (Number.isFinite(latNum) && Number.isFinite(lonNum)) {
        latitude = latNum;
        longitude = lonNum;
        locationName = geo.city || geo.region || locationName;
        isFallback = false;
      }
    }
  } catch {
    // Keep timezone fallback coordinates
  }

  // Step 2: Fetch real current weather from Open-Meteo (free, no key, CORS-enabled)
  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${latitude.toFixed(3)}` +
      `&longitude=${longitude.toFixed(3)}` +
      `&current=temperature_2m,relative_humidity_2m,cloud_cover,weather_code&timezone=auto`;

    const weatherRes = await fetchWithTimeout(url, 3800);
    if (weatherRes.ok) {
      const data = (await weatherRes.json()) as {
        current?: {
          temperature_2m?: number;
          relative_humidity_2m?: number;
          cloud_cover?: number;
          weather_code?: number;
        };
      };
      const cur = data.current;
      if (cur) {
        const temperatureC = Math.round(cur.temperature_2m ?? 16);
        const humidityPct = Math.round(cur.relative_humidity_2m ?? 58);
        const cloudCoverPct = Math.round(cur.cloud_cover ?? 45);
        const weatherCode = cur.weather_code ?? 2;
        return {
          locationName,
          latitude,
          longitude,
          temperatureC,
          humidityPct,
          cloudCoverPct,
          weatherCode,
          weatherSummary: describeWeatherCode(weatherCode),
          recommendedSunset: selectSunsetFromWeather(
            weatherCode,
            humidityPct,
            cloudCoverPct,
            temperatureC,
          ),
          isFallback,
        };
      }
    }
  } catch {
    // Graceful weather fallback if offline/blocked
  }

  return {
    locationName,
    latitude,
    longitude,
    temperatureC: 15,
    humidityPct: 62,
    cloudCoverPct: 45,
    weatherCode: 2,
    weatherSummary: 'Переменная облачность',
    recommendedSunset: 'rose-violet',
    isFallback: true,
  };
}
