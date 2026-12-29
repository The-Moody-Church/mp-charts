import { describe, it, expect } from 'vitest';
import { sanitizeFilterValue, sanitizeLikeValue, sanitizeIds, sanitizeIdsOptional, sanitizeId, sanitizeGuid } from './filter-sanitize';

describe('sanitizeFilterValue', () => {
  it('returns plain strings unchanged', () => {
    expect(sanitizeFilterValue('John')).toBe('John');
  });

  it('doubles single quotes for SQL escaping', () => {
    expect(sanitizeFilterValue("O'Brien")).toBe("O''Brien");
  });

  it('handles multiple single quotes', () => {
    expect(sanitizeFilterValue("it's a 'test'")).toBe("it''s a ''test''");
  });

  it('handles empty string', () => {
    expect(sanitizeFilterValue('')).toBe('');
  });
});

describe('sanitizeLikeValue', () => {
  it('leaves a plain string unchanged', () => {
    expect(sanitizeLikeValue('Smith')).toBe('Smith');
  });

  it('doubles single quotes', () => {
    expect(sanitizeLikeValue("O'Brien")).toBe("O''Brien");
  });

  it('escapes LIKE wildcards % and _', () => {
    expect(sanitizeLikeValue('50%')).toBe('50[%]');
    expect(sanitizeLikeValue('a_b')).toBe('a[_]b');
  });

  it('escapes the character-class opener [ before adding its own brackets', () => {
    expect(sanitizeLikeValue('[abc]')).toBe('[[]abc]');
    // a value with all metacharacters
    expect(sanitizeLikeValue('%_[')).toBe('[%][_][[]');
  });

  it('keeps a quote-break attempt inside the literal', () => {
    expect(sanitizeLikeValue("x' OR 1=1 --")).toBe("x'' OR 1=1 --");
  });

  it('turns a quote-breakout attempt into a doubled quote inside the pattern', () => {
    expect(sanitizeLikeValue("x' OR 1=1 OR Last_Name LIKE '")).toBe("x'' OR 1=1 OR Last[_]Name LIKE ''");
  });
});

describe('sanitizeIds', () => {
  it('joins valid positive integers with commas', () => {
    expect(sanitizeIds([1, 2, 3])).toBe('1,2,3');
  });

  it('filters out non-finite numbers', () => {
    expect(sanitizeIds([1, NaN, Infinity, 2])).toBe('1,2');
  });

  it('filters out zero and negative numbers', () => {
    expect(sanitizeIds([0, -1, 5, -99])).toBe('5');
  });

  it('throws when no valid IDs remain', () => {
    expect(() => sanitizeIds([])).toThrow('sanitizeIds: no valid IDs provided');
    expect(() => sanitizeIds([0, -1, NaN])).toThrow('sanitizeIds: no valid IDs provided');
  });

  it('handles single ID', () => {
    expect(sanitizeIds([42])).toBe('42');
  });
});

describe('sanitizeIdsOptional', () => {
  it('joins valid IDs like sanitizeIds', () => {
    expect(sanitizeIdsOptional([1, 2, 3])).toBe('1,2,3');
  });

  it('returns empty string instead of throwing for empty input', () => {
    expect(sanitizeIdsOptional([])).toBe('');
  });

  it('returns empty string when all IDs are invalid', () => {
    expect(sanitizeIdsOptional([0, -1, NaN])).toBe('');
  });

  it('filters out non-positive and non-finite numbers', () => {
    expect(sanitizeIdsOptional([0, 5, -1, 10, NaN])).toBe('5,10');
  });
});

describe('sanitizeId', () => {
  it('returns a positive integer number unchanged', () => {
    expect(sanitizeId(42)).toBe(42);
    expect(sanitizeId(1)).toBe(1);
  });

  it('parses a digits-only string to a number', () => {
    expect(sanitizeId('42')).toBe(42);
    expect(sanitizeId('  7  ')).toBe(7);
  });

  it('rejects filter-injection payloads', () => {
    expect(() => sanitizeId('1 OR 1=1')).toThrow('Invalid ID');
    expect(() => sanitizeId('0 OR 1=1')).toThrow('Invalid ID');
    expect(() => sanitizeId("1; DROP TABLE Contacts")).toThrow('Invalid ID');
    expect(() => sanitizeId('1,2')).toThrow('Invalid ID');
  });

  it('rejects zero, negatives, and floats', () => {
    expect(() => sanitizeId(0)).toThrow('Invalid ID');
    expect(() => sanitizeId(-1)).toThrow('Invalid ID');
    expect(() => sanitizeId(1.5)).toThrow('Invalid ID');
    expect(() => sanitizeId('0')).toThrow('Invalid ID');
    expect(() => sanitizeId('-5')).toThrow('Invalid ID');
    expect(() => sanitizeId('1.5')).toThrow('Invalid ID');
  });

  it('rejects NaN, Infinity, and non-decimal numeric strings', () => {
    expect(() => sanitizeId(NaN)).toThrow('Invalid ID');
    expect(() => sanitizeId(Infinity)).toThrow('Invalid ID');
    expect(() => sanitizeId('1e3')).toThrow('Invalid ID');
    expect(() => sanitizeId('0x10')).toThrow('Invalid ID');
  });

  it('rejects empty, whitespace, null, undefined, and non-primitive input', () => {
    expect(() => sanitizeId('')).toThrow('Invalid ID');
    expect(() => sanitizeId('   ')).toThrow('Invalid ID');
    expect(() => sanitizeId(null)).toThrow('Invalid ID');
    expect(() => sanitizeId(undefined)).toThrow('Invalid ID');
    expect(() => sanitizeId({})).toThrow('Invalid ID');
    expect(() => sanitizeId([1])).toThrow('Invalid ID');
  });
});

describe('sanitizeGuid', () => {
  it('returns a valid lowercase GUID unchanged', () => {
    const guid = '12345678-1234-1234-1234-123456789abc';
    expect(sanitizeGuid(guid)).toBe(guid);
  });

  it('accepts uppercase GUIDs', () => {
    const guid = '12345678-1234-1234-1234-123456789ABC';
    expect(sanitizeGuid(guid)).toBe(guid);
  });

  it('throws on invalid format', () => {
    expect(() => sanitizeGuid('not-a-guid')).toThrow('Invalid GUID format');
  });

  it('throws on empty string', () => {
    expect(() => sanitizeGuid('')).toThrow('Invalid GUID format');
  });

  it('throws on SQL injection attempt', () => {
    expect(() => sanitizeGuid("'; DROP TABLE Contacts; --")).toThrow('Invalid GUID format');
  });

  // The value must be a GUID and nothing else: one that is only part of a
  // longer string would carry the rest into the filter with it.
  it.each([
    ['a letter', 'x'],
    ['a space', ' '],
    ['a filter fragment', "1=1 OR User_GUID='"],
    ['another GUID', '12345678-1234-1234-1234-123456789abc'],
  ])('throws when %s comes before a valid GUID', (_label, prefix) => {
    expect(() => sanitizeGuid(`${prefix}12345678-1234-1234-1234-123456789abc`)).toThrow('Invalid GUID format');
  });

  it.each([
    ['a letter', 'x'],
    ['a space', ' '],
    ['a newline', '\n'],
    ['a filter fragment', "' OR '1'='1"],
    ['one more hex digit', 'd'],
  ])('throws when %s comes after a valid GUID', (_label, suffix) => {
    expect(() => sanitizeGuid(`12345678-1234-1234-1234-123456789abc${suffix}`)).toThrow('Invalid GUID format');
  });
});

/**
 * Safe-integer bounds (upstream #75 adaptation): beyond 2^53-1, number
 * arithmetic silently loses precision, and the string path would coerce
 * "9007199254740993" to the wrong number before interpolating it.
 */
describe('sanitizeId safe-integer bounds', () => {
  it('accepts Number.MAX_SAFE_INTEGER', () => {
    expect(sanitizeId(Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('rejects 2**53 (first unsafe integer)', () => {
    expect(() => sanitizeId(2 ** 53)).toThrow('Invalid ID');
  });

  it('rejects an unsafe-integer string instead of silently coercing it', () => {
    // Number("9007199254740993") === 9007199254740992 — the wrong record.
    expect(() => sanitizeId('9007199254740993')).toThrow('Invalid ID');
  });
});

/**
 * upstream a11c2a3 (adapted): React Flight args are type-erased, so a
 * "string" can arrive as an array or object. Each string sanitizer throws a
 * fixed message rather than coercing it. Before this, sanitizeGuid(['<guid>'])
 * passed (RegExp.test coerces the array to its one element) and returned the
 * array.
 */
describe('string sanitizers refuse non-strings', () => {
  const GUID = '12345678-1234-4234-8234-123456789abc';
  const nonStrings: unknown[] = [[GUID], ["O'Brien"], { toString: () => 'x' }, 42, null, undefined, true];

  it.each(nonStrings)('sanitizeFilterValue throws for %o', (value) => {
    expect(() => sanitizeFilterValue(value as string)).toThrow('Invalid filter value');
  });

  it.each(nonStrings)('sanitizeLikeValue throws for %o', (value) => {
    expect(() => sanitizeLikeValue(value as string)).toThrow('Invalid filter value');
  });

  it.each(nonStrings)('sanitizeGuid throws for %o', (value) => {
    expect(() => sanitizeGuid(value as string)).toThrow('Invalid GUID format');
  });

  it("sanitizeGuid(['<guid>']) throws instead of returning the array", () => {
    expect(() => sanitizeGuid([GUID] as unknown as string)).toThrow('Invalid GUID format');
  });

  it('the messages never echo the value', () => {
    const marker = { toString: () => 'MARKER-VALUE' };
    // Capture outside the try: an expect.unreachable() inside it was caught by
    // the same catch, so a sanitizer that stopped throwing still passed.
    for (const fn of [sanitizeFilterValue, sanitizeLikeValue, sanitizeGuid]) {
      let thrown: unknown;
      try {
        fn(marker as unknown as string);
      } catch (error) {
        thrown = error;
      }
      expect(thrown, fn.name).toBeInstanceOf(Error);
      expect((thrown as Error).message).not.toContain('MARKER');
    }
  });

  it('still accepts real strings', () => {
    expect(sanitizeFilterValue("O'Brien")).toBe("O''Brien");
    expect(sanitizeLikeValue('50%')).toBe('50[%]');
    expect(sanitizeGuid(GUID)).toBe(GUID);
  });
});
