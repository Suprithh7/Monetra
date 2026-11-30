// @ts-check
import { describe, it, expect } from 'vitest';
import { toMinorUnits, fromMinorUnits, parseMoney, formatMoney, safeAdd, safeSubtract } from './money.js';

describe('money utilities - integration', () => {
  describe('toMinorUnits / fromMinorUnits', () => {
    it('round-trips correctly', () => {
      expect(fromMinorUnits(toMinorUnits('10.50'))).toBe('10.50');
      expect(fromMinorUnits(toMinorUnits('0.01'))).toBe('0.01');
      expect(fromMinorUnits(toMinorUnits('100.99'))).toBe('100.99');
    });

    it('handles whole numbers', () => {
      expect(fromMinorUnits(toMinorUnits('100'))).toBe('100.00');
    });
  });

  describe('parseMoney / formatMoney', () => {
    it('parses string input', () => {
      const result = parseMoney('25.50');
      expect(result.major).toBe(25n);
      expect(result.minor).toBe(50n);
      expect(result.currency).toBe('USD');
    });

    it('formats money back to string', () => {
      expect(formatMoney(parseMoney('10.99'))).toBe('10.99 USD');
    });
  });

  describe('safeAdd / safeSubtract', () => {
    it('adds two amounts', () => {
      expect(safeAdd('10.00', '5.50')).toBe(1550n); // 15.50 in minor units
    });

    it('subtracts two amounts', () => {
      expect(safeSubtract('10.00', '4.25')).toBe(575n); // 5.75 in minor units
    });
  });
});
