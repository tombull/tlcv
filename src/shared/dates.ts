import type { PartialDate } from "./schemas/common";

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export type DateFormatStyle = "short" | "iso";

export function formatPartialDate(
  date: PartialDate,
  style: DateFormatStyle = "short",
): string {
  if (style === "iso" || date.length === 4) {
    return date;
  }

  const [year, monthStr] = date.split("-");
  const monthIndex = Number(monthStr) - 1;
  const monthName = MONTH_NAMES[monthIndex];

  if (!year || !monthName) {
    return date;
  }

  return `${monthName} ${year}`;
}

export function formatDateRange(
  start: PartialDate,
  end?: PartialDate,
  style: DateFormatStyle = "short",
): string {
  const startFormatted = formatPartialDate(start, style);
  const endFormatted = end ? formatPartialDate(end, style) : "Present";
  return `${startFormatted} – ${endFormatted}`;
}

function parsePartialDateTuple(date: PartialDate): [number, number] {
  const year = Number(date.slice(0, 4));
  const month = date.length === 7 ? Number(date.slice(5, 7)) : 0;
  return [year, month];
}

export function comparePartialDates(a: PartialDate, b: PartialDate): number {
  const [yearA, monthA] = parsePartialDateTuple(a);
  const [yearB, monthB] = parsePartialDateTuple(b);

  if (yearA !== yearB) {
    return yearA - yearB;
  }
  return monthA - monthB;
}

export function comparePartialDatesDesc(
  a: PartialDate,
  b: PartialDate,
): number {
  return comparePartialDates(b, a);
}
