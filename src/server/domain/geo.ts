import { config } from "../config.ts";

export function km(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const r = Math.PI / 180;
  const h = Math.sin(((bLat - aLat) * r) / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(((bLng - aLng) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

export const travelMinutes = (distanceKm: number) => Math.ceil((distanceKm / config.travelKmh) * 60);

export const CITIES: Record<string, [number, number]> = {
  Bengaluru: [12.9716, 77.5946], Mumbai: [19.076, 72.8777], Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867], Chennai: [13.0827, 80.2707], Pune: [18.5204, 73.8567],
};

export function matchCity(input: string): string | undefined {
  const s = input.trim().toLowerCase();
  const alias: Record<string, string> = { bangalore: "bengaluru", bombay: "mumbai", "new delhi": "delhi", madras: "chennai" };
  return Object.keys(CITIES).find((c) => c.toLowerCase() === (alias[s] ?? s));
}

export const istHour = (now = new Date()) => new Date(now.getTime() + 330 * 60000).getUTCHours();

export function withinHours(openHours: string, now = new Date()): boolean {
  const m = openHours.match(/^(\d\d):(\d\d)-(\d\d):(\d\d)$/);
  if (!m) return true;
  const ist = new Date(now.getTime() + 330 * 60000);
  const t = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const from = +m[1] * 60 + +m[2], to = +m[3] * 60 + +m[4];
  return from <= to ? t >= from && t < to : t >= from || t < to;
}
