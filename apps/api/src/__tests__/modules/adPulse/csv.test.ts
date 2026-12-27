import { escapeCsvCell, joinCsvRow } from '../../../lib/csv';

describe('ad pulse csv helpers', () => {
  it('quotes cells that contain csv control characters', () => {
    expect(escapeCsvCell('Growth, Retargeting')).toBe('"Growth, Retargeting"');
    expect(escapeCsvCell('He said "hello"')).toBe('"He said ""hello"""');
    expect(escapeCsvCell('Line 1\nLine 2')).toBe('"Line 1\nLine 2"');
  });

  it('guards formula-like strings but leaves numbers untouched', () => {
    expect(escapeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(joinCsvRow(['@risk', 42, null])).toBe("'@risk,42,");
  });
});
