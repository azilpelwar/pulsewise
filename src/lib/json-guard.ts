/** Deepest object/array nesting a request body may have. */
export const MAX_JSON_DEPTH = 32;

/**
 * Checks a parsed JSON body without recursion. Returns a message when the body is nested deeper than
 * MAX_JSON_DEPTH or holds a string or key with a NUL character (Postgres text and jsonb cannot store U+0000),
 * otherwise null.
 */
export function inspectJson(value: unknown): string | null {
  const stack: { v: unknown; depth: number }[] = [{ v: value, depth: 1 }];
  while (stack.length > 0) {
    const { v, depth } = stack.pop()!;
    if (typeof v === 'string') {
      if (v.includes('\u0000')) return 'Strings must not contain NUL characters';
    } else if (typeof v === 'object' && v !== null) {
      if (depth > MAX_JSON_DEPTH) return `JSON is nested deeper than ${MAX_JSON_DEPTH} levels`;
      if (Array.isArray(v)) {
        for (const item of v) stack.push({ v: item, depth: depth + 1 });
      } else {
        for (const [k, item] of Object.entries(v)) {
          if (k.includes('\u0000')) return 'Keys must not contain NUL characters';
          stack.push({ v: item, depth: depth + 1 });
        }
      }
    }
  }
  return null;
}
