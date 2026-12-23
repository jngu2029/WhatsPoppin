import { Venue, Report, ServerCrowd, backendLevel } from "./data";
export const API_URL = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, "");
export type Account = { username: string; first_name: string; token: string };
export class ApiError extends Error {
  constructor(message: string, public fields: Record<string, string[]> = {}, public status = 0, public code?: string) { super(message); }
}

function readResponse(status: number, body: string) {
  if (status === 204) return null;
  let json;
  try {
    json = JSON.parse(body);
  } catch (error) {
    if (status >= 200 && status < 300) throw error;
  }
  if (status < 200 || status >= 300) {
    throw new ApiError(
      json?.detail || json?.non_field_errors?.[0] || "Could not save your changes. Try again.",
      json ?? {}, status, typeof json?.code === "string" ? json.code : undefined,
    );
  }
  return json;
}

export async function request(
  path: string,
  options: RequestInit = {},
  token?: string,
  timeoutMs = 12000,
) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${API_URL}${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Token ${token}` } : {}),
        ...options.headers,
      },
    });
    return readResponse(response.status, await response.text());
  } finally {
    clearTimeout(timeout);
  }
}

export function uploadVenue(
  path: string, method: "PATCH" | "POST", body: FormData, token: string,
  onProgress: (percent: number) => void,
): Promise<{ id: number }> {
  return new Promise((resolve, reject) => {
    const upload = new XMLHttpRequest();
    upload.open(method, `${API_URL}${path}`);
    upload.timeout = 90_000;
    upload.setRequestHeader("Authorization", `Token ${token}`);
    upload.upload.onprogress = ({ lengthComputable, loaded, total }) => {
      if (lengthComputable && total > 0) onProgress(Math.min(100, Math.floor(100 * loaded / total)));
    };
    upload.onload = () => {
      try {
        resolve(readResponse(upload.status, upload.responseText));
      } catch (error) {
        reject(error);
      }
    };
    const interrupted = () => reject(new Error("Venue photo transfer interrupted."));
    upload.onerror = interrupted;
    upload.ontimeout = interrupted;
    upload.onabort = interrupted;
    upload.send(body);
  });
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
