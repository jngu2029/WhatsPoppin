// Weekly opening hours, stored the same way as the backend (venues/hours.py):
// seven entries, Monday first. Each is null for a closed day or an opening and
// closing time in 24-hour "HH:MM". A closing time at or before the opening time
// means the venue closes after midnight, so { open: "17:00", close: "02:00" }
// runs from 5 pm to 2 am the next morning.
export type DayHours = { open: string; close: string } | null;
export type WeeklyHours = DayHours[];

export const DAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const SHORT_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export type ClockTime = { hour: number; minute: number; period: "AM" | "PM" };

export function toClockTime(time: string): ClockTime {
  const [hour, minute] = time.split(":").map(Number);
  return { hour: hour % 12 || 12, minute, period: hour < 12 ? "AM" : "PM" };
}

export function fromClockTime({ hour, minute, period }: ClockTime): string {
  const hour24 = hour % 12 + (period === "PM" ? 12 : 0);
  return `${String(hour24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

const minutes = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};
const overnight = (day: NonNullable<DayHours>) =>
  minutes(day.close) <= minutes(day.open);

// "17:00" -> "5:00 pm", "17:30" -> "5:30 pm", "00:00" -> "12:00 am".
export function formatTime(time: string): string {
  const { hour, minute, period } = toClockTime(time);
  return `${hour}:${String(minute).padStart(2, "0")} ${period.toLowerCase()}`;
}

export function dayHoursLabel(day: DayHours): string {
  if (!day) return "Closed";
  const nextDay = overnight(day) && day.close !== "00:00" ? " (next day)" : "";
  return `${formatTime(day.open)}–${formatTime(day.close)}${nextDay}`;
}

// Reads what someone typed into a time box: "5pm", "5:30 PM", "17:00", "1730",
// "noon", "midnight". Returns "HH:MM", or null when it can't tell.
export function parseTime(text: string): string | null {
  const value = text.trim().toLowerCase().replace(/\./g, "");
  if (value === "noon") return "12:00";
  if (value === "midnight") return "00:00";
  const match = value.match(/^(\d{1,2})(?::?(\d{2}))?\s*(am|pm|a|p)?$/);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  const suffix = match[3]?.[0];
  if (minute > 59) return null;
  if (suffix) {
    if (hour < 1 || hour > 12) return null;
    if (suffix === "a" && hour === 12) hour = 0;
    if (suffix === "p" && hour !== 12) hour += 12;
  } else if (hour > 23) {
    return null;
  }
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

// Monday = 0, matching the stored order (JavaScript's getDay() starts on Sunday).
const weekday = (date: Date) => (date.getDay() + 6) % 7;

// The one line shown on a venue page, worked out for the time on the phone:
// "Open until 2:00 am", "Opens at 5:00 pm", "Closed now · opens Fri at 5:00 pm".
export function hoursLabel(
  hours: WeeklyHours | null | undefined,
  now = new Date(),
): string {
  if (!hours || hours.length !== 7) return "Hours not listed";
  const today = weekday(now);
  const current = now.getHours() * 60 + now.getMinutes();
  const yesterday = hours[(today + 6) % 7];
  if (yesterday && overnight(yesterday) && current < minutes(yesterday.close))
    return `Open until ${formatTime(yesterday.close)}`;
  const todays = hours[today];
  if (todays) {
    const opens = minutes(todays.open);
    if (current < opens) return `Opens at ${formatTime(todays.open)}`;
    if (overnight(todays) || current < minutes(todays.close))
      return `Open until ${formatTime(todays.close)}`;
  }
  for (let ahead = 1; ahead <= 7; ahead++) {
    const next = hours[(today + ahead) % 7];
    if (!next) continue;
    const when = ahead === 1 ? "tomorrow" : SHORT_DAYS[(today + ahead) % 7];
    return `Closed now · opens ${when} at ${formatTime(next.open)}`;
  }
  return "Closed";
}
