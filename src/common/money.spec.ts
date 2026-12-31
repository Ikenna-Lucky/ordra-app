import { Prisma } from '@prisma/client';
import {
  allocateMinorAmount,
  assertMoneyMinor,
  assertStoredQuantity,
  convertStoredQuantity,
  documentTotals,
  lineAmountMinor,
  MAX_MONEY_MINOR,
  taxAmountMinor,
} from './money';

describe('Money precision and storage limits', () => {
  it.each([NaN, Infinity, 0.5, -1, MAX_MONEY_MINOR + 1])(
    'rejects invalid nonnegative money: %s',
    (value) => {
      expect(() => assertMoneyMinor(value)).toThrow();
    },
  );
  it('keeps signed amounts within the documented storage range', () => {
    expect(assertMoneyMinor(-MAX_MONEY_MINOR, 'Balance', true)).toBe(-MAX_MONEY_MINOR);
    expect(() => assertMoneyMinor(-MAX_MONEY_MINOR - 1, 'Balance', true)).toThrow();
  });
  it('rounds decimal quantities half up without a binary floating-point detour', () => {
    expect(lineAmountMinor(100, '0.285')).toBe(29);
    expect(lineAmountMinor(100, '0.284999')).toBe(28);
    expect(lineAmountMinor(100, '0.285001')).toBe(29);
    expect(lineAmountMinor(100, '0.285', 4)).toBe(25);
    expect(() => lineAmountMinor(10, 1, 11)).toThrow('discount');
  });
  it('works out tax from an exact rate, rounding half up', () => {
    expect(taxAmountMinor(10000, '8.875')).toBe(888);
    expect(taxAmountMinor(10000, '8.874999')).toBe(887);
    expect(taxAmountMinor(50, 7)).toBe(4);
    expect(taxAmountMinor(0, 7)).toBe(0);
    expect(() => taxAmountMinor(MAX_MONEY_MINOR, 101)).toThrow('Calculated amount');
  });
  it('bounds calculated products and totals before persistence', () => {
    expect(lineAmountMinor(MAX_MONEY_MINOR, 1)).toBe(MAX_MONEY_MINOR);
    expect(() => lineAmountMinor(MAX_MONEY_MINOR, 2)).toThrow('Calculated amount');
    const full = {
      lineSubtotalMinor: MAX_MONEY_MINOR,
      taxTotalMinor: 0,
      lineTotalMinor: MAX_MONEY_MINOR,
    };
    expect(documentTotals([full]).grandTotalMinor).toBe(MAX_MONEY_MINOR);
    expect(() =>
      documentTotals([full, { lineSubtotalMinor: 1, taxTotalMinor: 0, lineTotalMinor: 1 }]),
    ).toThrow('Document');
    expect(() =>
      documentTotals([{ lineSubtotalMinor: 10, taxTotalMinor: 2, lineTotalMinor: 11 }]),
    ).toThrow('does not match');
  });
  it('gives each split its cumulative entitlement and leaves no final remainder', () => {
    let allocated = 0;
    const amounts = [0, 1, 2].map((previousQuantity) => {
      const amount = allocateMinorAmount(100, 1, 3, previousQuantity, allocated);
      allocated += amount;
      return amount;
    });
    expect(amounts).toEqual([33, 34, 33]);
    expect(allocated).toBe(100);
    expect(allocateMinorAmount(101, 1, 2, 1, 51)).toBe(50);
  });
  it('distinguishes a half from nearby ratios at the full stored quantity precision', () => {
    expect(allocateMinorAmount(1, '499999999999.999999', '999999999999.999999')).toBe(0);
    expect(allocateMinorAmount(1, '500000000000', '999999999999.999999')).toBe(1);
  });
  it('rejects excess quantities and inconsistent historical amounts', () => {
    expect(() => allocateMinorAmount(100, 2, 3, 2, 67)).toThrow('Allocation exceeds');
    expect(() => allocateMinorAmount(100, 1, 3, 0, 50)).toThrow('Calculated amount');
    expect(() => allocateMinorAmount(100, 1, 0)).toThrow();
  });
  it('converts units without rounding away sub-storage quantities', () => {
    expect(convertStoredQuantity('0.5', '3').toString()).toBe('1.5');
    expect(() => convertStoredQuantity('0.333333', '0.5')).toThrow('six decimal');
    expect(() => convertStoredQuantity('999999999999.999999', '0.999999')).toThrow('six decimal');
  });
  it('rejects quantities that PostgreSQL would silently round', () => {
    expect(assertStoredQuantity(new Prisma.Decimal('0.000001')).toString()).toBe('0.000001');
    expect(() => assertStoredQuantity('0.0000001')).toThrow('six decimal');
    expect(() => assertStoredQuantity('1000000000000')).toThrow('fit storage');
  });
});
