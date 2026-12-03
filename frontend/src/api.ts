import { Venue, Report, ServerCrowd, backendLevel } from "./data";
export const API_URL = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, "");
export type Account = { username: string; first_name: string; token: string };
export class ApiError extends Error {
  constructor(message: string, public fields: Record<string, string[]> = {}, public status = 0) { super(message); }
}
export async function request(
  path: string,
  options: RequestInit = {},
  token?: string,
) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(`${API_URL}${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Token ${token}` } : {}),
        ...options.headers,
      },
    });
    const json = response.status === 204 ? null : await response.json();
    if (!response.ok)
      throw new ApiError(
        json?.detail ||
          json?.non_field_errors?.[0] ||
          "Could not save your changes. Try again.",
        json, response.status,
      );
    return json;
  } finally {
    clearTimeout(timeout);
  }
}
export async function loadVenues(): Promise<{
  venues: Venue[];
  reports: Report[];
  crowd: Record<number, ServerCrowd>;
}> {
  const data = await request("/venues/");
  return {
    venues: data.map((v: any) => ({
      id: v.id,
      name: v.name,
      kind: "Bar & nightlife",
      address: v.address,
      zipCode: v.zip_code,
      city: `${v.city}, ${v.state}`,
      latitude: Number(v.latitude),
      longitude: Number(v.longitude),
      image:
        v.image_url && !v.image_url.includes("example.com") ? v.image_url : "",
      description: v.description,
      cover: Number(v.cover_fee),
      hours: Array.isArray(v.hours) && v.hours.length === 7 ? v.hours : null,
    })),
    reports: data.flatMap((v: any) =>
      v.reports.map((r: any) => ({
        id: String(r.id),
        venueId: v.id,
        level: backendLevel(r.crowd_level),
        createdAt: r.created_at,
        wait: r.wait_time === 5 ? null : r.wait_time,
        verified: !!r.verified_nearby,
        authorRole: r.author_role,
      })),
    ),
    crowd: Object.fromEntries(data.map((v: any) => [v.id, v.crowd])),
  };
}
