export function field(value: unknown, max: number) {
  if (typeof value !== "string" || value.length > max || /\p{Cc}/u.test(value.replace(/[\t\r\n]/g, ""))) return;
  return value.trim().replace(/\s+/gu, " ");
}
