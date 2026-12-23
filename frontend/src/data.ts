import { WeeklyHours } from "./hours";
import { levels } from "./theme";

export type Report = {
  id: string;
  venueId: number;
  level: number;
  createdAt: string;
  wait: number | null;
  mine?: boolean;
  authorRole?: "Admin" | "Staff" | "Community member";
  // True when the server confirmed the reporter was at the venue.
  verified?: boolean;
};
// Crowd consensus the backend computes for a venue (backend/reports/consensus.py).
export type ServerCrowd = {
  level: number | null;
  report_count: number;
  confidence: "low" | "medium" | "high" | null;
  updated_at: string | null;
};
export type Venue = {
  id: number;
  name: string;
  kind: string;
  address: string;
  zipCode?: string;
  city: string;
  latitude: number;
  longitude: number;
  image: string;
  description: string;
  cover: number | null;
  hours: WeeklyHours | null;
};
export const collegePark = { latitude: 38.9822, longitude: -76.9373 };
export function backendLevel(value: number): number {
  return value <= 1 ? 0 : value === 2 ? 1 : value <= 4 ? 2 : 3;
}
export function distanceMiles(
  venue: Pick<Venue, "latitude" | "longitude">,
  origin = collegePark,
) {
  const r = Math.PI / 180;
  const a =
    Math.sin(((venue.latitude - origin.latitude) * r) / 2) ** 2 +
    Math.cos(origin.latitude * r) *
      Math.cos(venue.latitude * r) *
      Math.sin(((venue.longitude - origin.longitude) * r) / 2) ** 2;
  return 3958.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
// Estimate consensus from reports when a server summary is unavailable. Keep in sync with
// backend/reports/consensus.py. The backend also counts each user once, which
// the app cannot do because reports carry no user id.
const HALF_LIFE_MINUTES = 10;
const UNVERIFIED_WEIGHT = 0.3;
export function localConsensus(recent: Report[], now: number): number | null {
  if (!recent.length) return null;
  const weighted = recent
    .map((r) => ({
      level: r.level,
      weight:
        0.5 ** (Math.max(0, now - Date.parse(r.createdAt)) / 60000 / HALF_LIFE_MINUTES) *
        (r.verified === false ? UNVERIFIED_WEIGHT : 1),
    }))
    .sort((a, b) => a.level - b.level);
  const half = weighted.reduce((sum, r) => sum + r.weight, 0) / 2;
  let running = 0;
  for (let i = 0; i < weighted.length; i++) {
    running += weighted[i].weight;
    if (running > half + 1e-9) return weighted[i].level;
    if (Math.abs(running - half) <= 1e-9 && i + 1 < weighted.length)
      return Math.floor((weighted[i].level + weighted[i + 1].level) / 2 + 0.5);
  }
  return weighted[weighted.length - 1].level;
}
export function crowdSummary(
  venueId: number,
  reports: Report[],
  now = Date.now(),
  crowd?: ServerCrowd,
) {
  const all = reports
    .filter((r) => r.venueId === venueId)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const latest = all[0];
  const age = latest
    ? Math.max(0, Math.floor((now - Date.parse(latest.createdAt)) / 60000))
    : null;
  const recent = all.filter((r) => now - Date.parse(r.createdAt) <= 30 * 60000);
  // The level shown to people is the consensus of recent reports, not the latest one.
  const level = crowd
    ? crowd.level === null
      ? null
      : backendLevel(crowd.level)
    : localConsensus(recent, now);
  return {
    latest,
    level,
    age,
    stale: age === null || age > 30 || level === null,
    recent,
    agreeing: recent.filter((r) => r.level === level).length,
    total: recent.length,
  };
}
// Sign-in accepts a username or an email. Anything with "@" is treated as an
// email and must look like one before it is sent. The server checks it fully.
export function signInIdentifierError(value: string): string | null {
  const login = value.trim();
  if (!login) return "Enter your username or email.";
  if (login.includes("@") && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(login))
    return "Enter a valid email address.";
  return null;
}
export function ageLabel(age: number | null) {
  return age === null
    ? "No reports yet"
    : age === 0
      ? "Just now"
      : age < 60
        ? `${age} min ago`
        : age < 1440
          ? `${Math.floor(age / 60)} hr ago`
          : `${Math.floor(age / 1440)} days ago`;
}

// The trend graph covers the past hour with a dot every 7.5 minutes (9 dots).
// Report counts and "agree" numbers still use only the past 30 minutes.
const TREND_MINUTES = 60;
const BUCKET_MINUTES = 7.5;
export function crowdTrendBuckets(reports: Report[], now = Date.now()) {
  const marks = Array.from(
    { length: TREND_MINUTES / BUCKET_MINUTES + 1 },
    (_, i) => TREND_MINUTES - i * BUCKET_MINUTES,
  );
  return marks.map((minutes) => {
    const end = now - Math.max(0, minutes - BUCKET_MINUTES / 2) * 60000;
    const start = now - Math.min(TREND_MINUTES, minutes + BUCKET_MINUTES / 2) * 60000;
    const matches = reports.filter(
      (r) => Date.parse(r.createdAt) >= start && Date.parse(r.createdAt) <= end,
    );
    return matches.length
      ? matches.reduce((sum, r) => sum + r.level, 0) / matches.length
      : null;
  });
}

export function crowdTrendRange(venueId: number, reports: Report[], now = Date.now()) {
  const values = crowdTrendBuckets(reports.filter((report) => report.venueId === venueId), now)
    .filter((value): value is number => value !== null);
  if (!values.length) return null;

  const low = Math.round(Math.min(...values));
  const high = Math.round(Math.max(...values));
  const label = low === high ? levels[low].name : levels[low].name + "–" + levels[high].name;
  return { low, high, label };
}

// How close (in levels) the graph's dot must be to a level's line to count as
// that level. Farther than this from every line, it shows as in between.
const LEVEL_SNAP = 0.25;

// Where the venue page's trend graph puts its newest dot (0 = Quiet … 3 = Packed).
export function currentCrowdPosition(venueId: number, reports: Report[], now = Date.now()) {
  const buckets = crowdTrendBuckets(reports.filter((r) => r.venueId === venueId), now);
  for (let i = buckets.length - 1; i >= 0; i--) if (buckets[i] !== null) return buckets[i];
  return null;
}

// Turns a dot position into a level ("Busy") or an in-between level
// ("Busy–Packed"), plus how many meter bars to fill (e.g. 3.5).
export function crowdPositionLevel(value: number) {
  const nearest = Math.min(levels.length - 1, Math.max(0, Math.round(value)));
  if (Math.abs(value - nearest) <= LEVEL_SNAP)
    return { low: nearest, high: nearest, label: levels[nearest].name, bars: nearest + 1 };
  const low = Math.min(levels.length - 2, Math.max(0, Math.floor(value)));
  return {
    low,
    high: low + 1,
    label: `${levels[low].name}–${levels[low + 1].name}`,
    bars: low + 1.5,
  };
}

// The level every screen shows: lists, map, filters, sorting, and the venue page.
// It follows the newest dot on the venue's trend graph, so an in-between dot reads
// "Moderate–Busy". With no dot (server level only) it falls back to the consensus.
export function crowdNow(venueId: number, reports: Report[], now = Date.now(), crowd?: ServerCrowd) {
  const summary = crowdSummary(venueId, reports, now, crowd);
  if (summary.stale || summary.level === null)
    return { summary, stale: true, label: "Needs update", low: null, high: null, bars: 0, value: null };
  const position = currentCrowdPosition(venueId, reports, now);
  const shown =
    position !== null
      ? crowdPositionLevel(position)
      : { low: summary.level, high: summary.level, label: levels[summary.level].name, bars: summary.level + 1 };
  return { summary, stale: false, ...shown, value: position ?? summary.level };
}

// Is the crowd growing or shrinking? Compares the newest dot on the trend graph
// with the one before it. Half a level or more counts as a change.
export function crowdDirection(venueId: number, reports: Report[], now = Date.now()) {
  const dots = crowdTrendBuckets(reports.filter((r) => r.venueId === venueId), now).filter(
    (value): value is number => value !== null,
  );
  if (dots.length < 2) return null;
  const change = dots[dots.length - 1] - dots[dots.length - 2];
  return change >= 0.5 ? "up" : change <= -0.5 ? "down" : null;
}

export function crowdTrendLabel(venueId: number, reports: Report[], now = Date.now()) {
  const position = currentCrowdPosition(venueId, reports, now);
  return position === null ? null : crowdPositionLevel(position).label;
}
