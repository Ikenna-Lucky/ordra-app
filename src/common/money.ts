import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export const MAX_MONEY_MINOR = 2_147_483_647;
const QUANTITY_SCALE = 1_000_000n;

export function assertMoneyMinor(value: number, label = 'Amount', signed = false) {
  if (
    !Number.isInteger(value) ||
    value > MAX_MONEY_MINOR ||
    value < (signed ? -MAX_MONEY_MINOR : 0)
  ) {
    throw new BadRequestException(
      `${label} must be an integer between ${signed ? -MAX_MONEY_MINOR : 0} and ${MAX_MONEY_MINOR} minor units.`,
    );
  }
  return value;
}

export function assertStoredQuantity(value: Prisma.Decimal.Value) {
  const quantity = new Prisma.Decimal(value);
  if (
    !quantity.isFinite() ||
    quantity.lt(0) ||
    quantity.gt('999999999999.999999') ||
    quantity.decimalPlaces() > 6
  ) {
    throw new BadRequestException(
      'Quantity must fit storage exactly, with at most six decimal places.',
    );
  }
  return quantity;
}

function quantityMicros(value: Prisma.Decimal.Value) {
  return BigInt(assertStoredQuantity(value).mul(QUANTITY_SCALE.toString()).toFixed(0));
}

export function convertStoredQuantity(
  quantity: Prisma.Decimal.Value,
  factor: Prisma.Decimal.Value,
) {
  const product = quantityMicros(quantity) * quantityMicros(factor);
  if (product % QUANTITY_SCALE !== 0n) {
    throw new BadRequestException('Converted quantity must have at most six decimal places.');
  }
  const micros = product / QUANTITY_SCALE;
  if (micros > 999_999_999_999_999_999n) {
    throw new BadRequestException('Converted quantity exceeds storage limits.');
  }
  return new Prisma.Decimal(micros.toString()).div(QUANTITY_SCALE.toString());
}

function checkedMinor(value: bigint) {
  if (value < 0n || value > BigInt(MAX_MONEY_MINOR)) {
    throw new BadRequestException(
      `Calculated amount must be between 0 and ${MAX_MONEY_MINOR} minor units.`,
    );
  }
  return Number(value);
}

function roundRatio(numerator: bigint, denominator: bigint) {
  // Integer division keeps values just above or below a half from drifting across it.
  return (numerator * 2n + denominator) / (denominator * 2n);
}

export function lineAmountMinor(
  unitAmountMinor: number,
  quantity: Prisma.Decimal.Value,
  discountMinor = 0,
) {
  assertMoneyMinor(unitAmountMinor, 'Unit amount');
  assertMoneyMinor(discountMinor, 'Discount');
  const gross = roundRatio(BigInt(unitAmountMinor) * quantityMicros(quantity), QUANTITY_SCALE);
  if (gross < BigInt(discountMinor))
    throw new BadRequestException('Line discount cannot exceed line subtotal.');
  return checkedMinor(gross - BigInt(discountMinor));
}

export function allocateMinorAmount(
  totalMinor: number,
  quantity: Prisma.Decimal.Value,
  totalQuantity: Prisma.Decimal.Value,
  allocatedQuantity: Prisma.Decimal.Value = 0,
  allocatedMinor = 0,
) {
  assertMoneyMinor(totalMinor, 'Source amount');
  assertMoneyMinor(allocatedMinor, 'Previously allocated amount');
  const current = quantityMicros(quantity);
  const total = quantityMicros(totalQuantity);
  const previous = quantityMicros(allocatedQuantity);
  if (current <= 0n || total <= 0n || previous + current > total || allocatedMinor > totalMinor) {
    throw new BadRequestException('Allocation exceeds the source quantity or amount.');
  }
  // Each document receives the cumulative rounded entitlement less amounts already issued.
  // The final split therefore consumes the source remainder instead of rounding it again.
  const cumulative = roundRatio(BigInt(totalMinor) * (previous + current), total);
  return checkedMinor(cumulative - BigInt(allocatedMinor));
}

// Rounds half a cent up. The rate keeps six decimals, so 8.875% stays exact.
export function taxAmountMinor(amountMinor: number, ratePercent: Prisma.Decimal.Value) {
  assertMoneyMinor(amountMinor, 'Taxed amount');
  return checkedMinor(
    roundRatio(BigInt(amountMinor) * quantityMicros(ratePercent), 100n * QUANTITY_SCALE),
  );
}

type MoneyLine = { lineSubtotalMinor: number; taxTotalMinor: number; lineTotalMinor: number };
export function documentTotals(lines: MoneyLine[]) {
  return lines.reduce(
    (totals, line) => {
      assertMoneyMinor(line.lineSubtotalMinor, 'Line subtotal');
      assertMoneyMinor(line.taxTotalMinor, 'Line tax');
      assertMoneyMinor(line.lineTotalMinor, 'Line total');
      if (line.lineSubtotalMinor + line.taxTotalMinor !== line.lineTotalMinor)
        throw new BadRequestException('Line total does not match its subtotal and tax.');
      return {
        subtotalMinor: assertMoneyMinor(
          totals.subtotalMinor + line.lineSubtotalMinor,
          'Document subtotal',
        ),
        taxTotalMinor: assertMoneyMinor(totals.taxTotalMinor + line.taxTotalMinor, 'Document tax'),
        grandTotalMinor: assertMoneyMinor(
          totals.grandTotalMinor + line.lineTotalMinor,
          'Document total',
        ),
      };
    },
    { subtotalMinor: 0, taxTotalMinor: 0, grandTotalMinor: 0 },
  );
}
