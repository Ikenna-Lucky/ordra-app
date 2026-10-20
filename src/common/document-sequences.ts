import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export const DOCUMENT_SEQUENCE_TYPES = [
  'SALES_ORDER',
  'PURCHASE_ORDER',
  'INVOICE',
  'SUPPLIER_BILL',
] as const;

export type DocumentSequenceType = (typeof DOCUMENT_SEQUENCE_TYPES)[number];

export const DOCUMENT_SEQUENCE_DEFAULT_PREFIX: Record<DocumentSequenceType, string> = {
  SALES_ORDER: 'SO-',
  PURCHASE_ORDER: 'PO-',
  INVOICE: 'INV-',
  SUPPLIER_BILL: 'BILL-',
};

export function formatDocumentReference(prefix: string, padding: number, value: number) {
  return `${prefix}${String(value).padStart(padding, '0')}`;
}

export async function nextDocumentReference(
  tx: Prisma.TransactionClient,
  tenantId: string,
  documentType: DocumentSequenceType,
) {
  const defaults = DOCUMENT_SEQUENCE_DEFAULT_PREFIX[documentType];
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const sequence = await tx.documentSequence.upsert({
      where: { tenantId_documentType: { tenantId, documentType } },
      create: { tenantId, documentType, prefix: defaults, padding: 6, nextValue: 2 },
      update: { nextValue: { increment: 1 } },
    });
    const reference = formatDocumentReference(sequence.prefix, sequence.padding, sequence.nextValue - 1);
    const where = { tenantId_reference: { tenantId, reference } };
    const existing =
      documentType === 'SALES_ORDER'
        ? await tx.salesOrder.findUnique({ where, select: { id: true } })
        : documentType === 'PURCHASE_ORDER'
          ? await tx.purchaseOrder.findUnique({ where, select: { id: true } })
          : documentType === 'INVOICE'
            ? await tx.invoice.findUnique({ where, select: { id: true } })
            : await tx.supplierBill.findUnique({ where, select: { id: true } });
    if (!existing) return reference;
  }
  throw new BadRequestException('Number sequence overlaps too many existing records. Raise its next number.');
}
