import { distKm } from './api';

/**
 * Nearest monitoring-station data from WAQI (waqi.info / aqicn.org) —
 * the same government & embassy monitors IQAir-style sites aggregate.
 * Server-only (keeps WAQI_TOKEN secret). Returns null whenever a station
 * value is unavailable, so callers fall back to the CAMS model.
 */

export interface StationAir {
  aqi: number;
  pollutants: {
    pm25: number | null;
    pm10: number | null;
    o3: number | null;
    no2: number | null;
    so2: number | null;
    co: number | null;
  };
  updated: string;
  station: string;
}

const TOKEN = process.env.WAQI_TOKEN;
const TTL = 10 * 60 * 1000;
const MAX_STATION_KM = 40;

const cache = new Map<string, { at: number; data: StationAir | null }>();

/* US EPA AQI sub-index → concentration (µg/m³) segments, reverse-lerped.
   Gas segments pre-converted from ppb/ppm at 25 °C, 1 atm. */
type Seg = [number, number, number, number]; // aqiLo, aqiHi, concLo, concHi

const SUB_BREAKS: Record<string, Seg[]> = {
  pm25: [
    [0, 50, 0, 9],
    [50, 100, 9, 35.4],
    [100, 150, 35.4, 55.4],
    [150, 200, 55.4, 125.4],
    [200, 300, 125.4, 225.4],
    [300, 500, 225.4, 500.4],
  ],
  pm10: [
    [0, 50, 0, 54],
    [50, 100, 54, 154],
    [100, 150, 154, 254],
    [150, 200, 254, 354],
    [200, 300, 354, 424],
    [300, 400, 424, 504],
    [400, 500, 504, 604],
  ],
  o3: [
    [0, 50, 0, 106],
    [50, 100, 106, 137],
    [100, 150, 137, 167],
    [150, 200, 167, 206],
    [200, 300, 206, 393],
  ],
  no2: [
    [0, 50, 0, 100],
    [50, 100, 100, 188],
    [100, 150, 188, 677],
    [150, 200, 677, 1220],
    [200, 300, 1220, 2348],
    [300, 400, 2348, 3100],
    [400, 500, 3100, 3852],
  ],
  so2: [
    [0, 50, 0, 92],
    [50, 100, 92, 197],
    [100, 150, 197, 485],
    [150, 200, 485, 796],
    [200, 300, 796, 1582],
    [300, 400, 1582, 2107],
    [400, 500, 2107, 2630],
  ],
  co: [
    [0, 50, 0, 5038],
    [50, 100, 5038, 10763],
    [100, 150, 10763, 14198],
    [150, 200, 14198, 17635],
    [200, 300, 17635, 34810],
    [300, 400, 34810, 46258],
    [400, 500, 46258, 57708],
  ],
};

function concFromSub(key: string, v: number): number | null {
  const segs = SUB_BREAKS[key];
  if (!segs) return null;
  for (const [al, ah, cl, ch] of segs) {
    if (v <= ah) return cl + ((ch - cl) * (v - al)) / (ah - al);
  }
  return segs[segs.length - 1][3];
}

interface WaqiIaqi {
  [k: string]: { v: number } | undefined;
}

interface WaqiResponse {
  status: string;
  data?: {
    aqi?: number | string;
    iaqi?: WaqiIaqi;
    time?: { iso?: string };
    city?: { name?: string; geo?: [number, number] };
  };
}

async function fetchStation(lat: number, lon: number): Promise<StationAir | null> {
  if (!TOKEN) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4000);
  try {
    const r = await fetch(
      `https://api.waqi.info/feed/geo:${lat.toFixed(4)};${lon.toFixed(4)}/?token=${TOKEN}`,
      { signal: ctl.signal, cache: 'no-store' },
    );
    if (!r.ok) return null;
    const j = (await r.json()) as WaqiResponse;
    if (j.status !== 'ok' || !j.data) return null;
    const aqi = j.data.aqi;
    if (typeof aqi !== 'number' || !Number.isFinite(aqi)) return null;
    const geo = j.data.city?.geo;
    if (geo && distKm({ lat, lon }, { lat: geo[0], lon: geo[1] }) > MAX_STATION_KM) return null;
    const iaqi = j.data.iaqi ?? {};
    const sub = (k: string) => {
      const v = iaqi[k]?.v;
      return typeof v === 'number' && Number.isFinite(v) ? concFromSub(k, v) : null;
    };
    return {
      aqi: Math.round(aqi),
      pollutants: {
        pm25: sub('pm25'),
        pm10: sub('pm10'),
        o3: sub('o3'),
        no2: sub('no2'),
        so2: sub('so2'),
        co: sub('co'),
      },
      updated: j.data.time?.iso ?? new Date().toISOString(),
      station: j.data.city?.name ?? '',
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function nearestStation(lat: number, lon: number): Promise<StationAir | null> {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.data;
  const data = await fetchStation(lat, lon);
  cache.set(key, { at: Date.now(), data });
  return data;
}
