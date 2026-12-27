// Prisma turns a case-insensitive filter into ILIKE without escaping, so _ and % would match other people's records.
const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&');

export function equalsIgnoringCase(value: string) {
  return { equals: escapeLike(value), mode: 'insensitive' as const };
}

export function containsIgnoringCase(value: string) {
  return { contains: escapeLike(value), mode: 'insensitive' as const };
}
