/**
 * 天气与城市环境查询服务：优先走 UApiPro（一次请求同时拿城市与天气），失败回退出口 IP 定位 + Open-Meteo。
 * 内置 1 小时缓存，手动刷新传 fresh=true 跳过缓存。
 * @module my-pet/main/environment/service
 */
import type { EnvironmentSnapshot } from '../../shared/types.ts';
import { wmoText } from './wmo-code.ts';

const CACHE_TTL_MS = 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;

interface UApiWeatherResp {
  city?: string;
  weather?: string;
  temperature?: number | string;
  feels_like?: number | string;
  humidity?: number | string;
  wind_speed?: number | string;
}

function toFiniteNumber(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const m = v.match(/-?\d+(?:\.\d+)?/);
    if (m) {
      const n = Number(m[0]);
      if (Number.isFinite(n)) return n;
    }
  }
  return undefined;
}

async function fetchJsonWithTimeout<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    headers: { accept: 'application/json', 'user-agent': 'my-pet/1.0' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function queryUApi(cityOverride?: string): Promise<EnvironmentSnapshot> {
  const query = cityOverride ? `?city=${encodeURIComponent(cityOverride)}` : '';
  const data = await fetchJsonWithTimeout<UApiWeatherResp>(`https://uapis.cn/api/v1/misc/weather${query}`);
  const city = typeof data.city === 'string' && data.city.trim() ? data.city.trim() : cityOverride || '';
  const weatherText = typeof data.weather === 'string' && data.weather.trim() ? data.weather.trim() : '';
  if (!city || !weatherText) throw new Error('UApiPro 响应缺少城市或天气字段');
  return {
    city,
    cityEstimated: !cityOverride,
    weatherText,
    temperatureC: toFiniteNumber(data.temperature),
    feelsLikeC: toFiniteNumber(data.feels_like),
    humidity: toFiniteNumber(data.humidity),
    windSpeedKmh: toFiniteNumber(data.wind_speed),
    updatedAt: Date.now(),
  };
}

async function resolveCoordsByIp(): Promise<{ city: string; lat: number; lon: number }> {
  try {
    const r = await fetchJsonWithTimeout<{ city?: string; latitude?: number; longitude?: number }>(
      'https://ipwho.is/',
    );
    if (typeof r.latitude === 'number' && typeof r.longitude === 'number') {
      return { city: r.city || '本地', lat: r.latitude, lon: r.longitude };
    }
  } catch {
    /* fallback to ip-api */
  }
  const r2 = await fetchJsonWithTimeout<{ city?: string; lat?: number; lon?: number }>(
    'http://ip-api.com/json/?lang=zh-CN',
  );
  if (typeof r2.lat === 'number' && typeof r2.lon === 'number') {
    return { city: r2.city || '本地', lat: r2.lat, lon: r2.lon };
  }
  throw new Error('IP 粗定位失败');
}

async function queryOpenMeteo(cityOverride?: string): Promise<EnvironmentSnapshot> {
  let city = cityOverride || '';
  let lat: number;
  let lon: number;
  if (cityOverride) {
    const geo = await fetchJsonWithTimeout<{
      results?: Array<{ name?: string; latitude?: number; longitude?: number }>;
    }>(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cityOverride)}&count=1&language=zh`,
    );
    const hit = geo.results?.[0];
    if (!hit || typeof hit.latitude !== 'number' || typeof hit.longitude !== 'number') {
      throw new Error(`未找到城市：${cityOverride}`);
    }
    city = hit.name || cityOverride;
    lat = hit.latitude;
    lon = hit.longitude;
  } else {
    const ip = await resolveCoordsByIp();
    city = ip.city;
    lat = ip.lat;
    lon = ip.lon;
  }

  const w = await fetchJsonWithTimeout<{
    current?: {
      temperature_2m?: number;
      apparent_temperature?: number;
      relative_humidity_2m?: number;
      wind_speed_10m?: number;
      weather_code?: number;
    };
  }>(
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code&timezone=auto`,
  );
  const cur = w.current;
  if (!cur) throw new Error('Open-Meteo 缺少 current 字段');
  const code = typeof cur.weather_code === 'number' ? cur.weather_code : undefined;
  return {
    city,
    cityEstimated: !cityOverride,
    weatherText: code !== undefined ? wmoText(code) : '未知',
    temperatureC: toFiniteNumber(cur.temperature_2m),
    feelsLikeC: toFiniteNumber(cur.apparent_temperature),
    humidity: toFiniteNumber(cur.relative_humidity_2m),
    windSpeedKmh: toFiniteNumber(cur.wind_speed_10m),
    weatherCode: code,
    updatedAt: Date.now(),
  };
}

export interface EnvironmentService {
  get(opts?: { fresh?: boolean }): Promise<EnvironmentSnapshot>;
  formatForPrompt(): Promise<string>;
}

export function createEnvironmentService(getCityOverride: () => string): EnvironmentService {
  let cached: { cityKey: string; data: EnvironmentSnapshot } | null = null;

  async function get(opts?: { fresh?: boolean }): Promise<EnvironmentSnapshot> {
    const cityOverride = getCityOverride().trim();
    if (
      !opts?.fresh &&
      cached &&
      cached.cityKey === cityOverride &&
      Date.now() - cached.data.updatedAt < CACHE_TTL_MS &&
      !cached.data.error
    ) {
      return cached.data;
    }

    try {
      const data = await queryUApi(cityOverride || undefined);
      cached = { cityKey: cityOverride, data };
      return data;
    } catch {
      try {
        const data = await queryOpenMeteo(cityOverride || undefined);
        cached = { cityKey: cityOverride, data };
        return data;
      } catch (error) {
        return {
          city: cityOverride || '',
          cityEstimated: !cityOverride,
          weatherText: '',
          updatedAt: Date.now(),
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }
  }

  async function formatForPrompt(): Promise<string> {
    const env = await get({ fresh: false });
    if (env.error || !env.weatherText) {
      return '当下天气：这次没查到（被问到天气时老实说不知道，不要编造）。';
    }
    const loc = env.cityEstimated ? `${env.city}（按出口 IP 粗估，不一定准）` : env.city;
    const details: string[] = [env.weatherText];
    if (env.temperatureC !== undefined) details.push(`气温 ${env.temperatureC}℃`);
    if (env.feelsLikeC !== undefined) details.push(`体感 ${env.feelsLikeC}℃`);
    if (env.humidity !== undefined) details.push(`湿度 ${env.humidity}%`);
    if (env.windSpeedKmh !== undefined) details.push(`风速 ${env.windSpeedKmh}km/h`);
    return `当下环境：${loc}，${details.join('，')}。`;
  }

  return { get, formatForPrompt };
}
