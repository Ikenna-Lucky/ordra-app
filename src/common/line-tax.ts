import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma, TaxType } from '@prisma/client';
import { taxAmountMinor } from './money';

const day = (date: Date) => date.toISOString().slice(0, 10);

// Works out the tax for one order line. A code we can't use is refused, so nobody is charged 0 by mistake.
export async function lineTaxMinor(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taxCodeId: string | undefined,
  orderDate: Date,
  lineSubtotalMinor: number,
) {
  if (!taxCodeId) return 0;

  const taxCode = await tx.taxCode.findFirst({ where: { id: taxCodeId, tenantId } });
  if (!taxCode) throw new NotFoundException('Tax code not found for this tenant.');

  const { code, effectiveFrom, effectiveTo, ratePercent } = taxCode;
  if (!taxCode.isActive) {
    throw new BadRequestException(`Tax code ${code} is turned off. Choose another one.`);
  }
  if (day(orderDate) < day(effectiveFrom)) {
    throw new BadRequestException(`Tax code ${code} starts on ${day(effectiveFrom)}.`);
  }
  if (effectiveTo && day(orderDate) > day(effectiveTo)) {
    throw new BadRequestException(`Tax code ${code} ended on ${day(effectiveTo)}.`);
  }
  if (taxCode.taxType === TaxType.EXEMPT) return 0;
  if (taxCode.taxType === TaxType.WITHHOLDING) {
    throw new BadRequestException(`Tax code ${code} is a withholding tax. Choose another one.`);
  }
  if (!ratePercent) {
    throw new BadRequestException(`Tax code ${code} has no rate. Choose another one.`);
  }

  return taxAmountMinor(lineSubtotalMinor, ratePercent);
}
