import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { createReadStream } from 'fs';
import { mkdtemp, open, rmdir, unlink } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { PrismaService } from '../database/prisma.service';

// Explicitly reviewed business tables. Authentication, platform billing, job internals,
// audit metadata, and stored file bytes are outside this portable record set.
export const TENANT_BUSINESS_MODELS = [
  'tenantMarketSettings', 'branch', 'warehouse', 'productCategory', 'unitOfMeasure',
  'product', 'productUnitConversion', 'partner', 'chartAccount', 'accountingPeriod',
  'journal', 'journalLine', 'taxCode', 'bankAccount', 'bankStatement',
  'bankStatementLine', 'bankReconciliationMatch', 'priceList', 'priceListItem',
  'stockBalance', 'stockMovement', 'stockReservation', 'stockTransfer',
  'stockTransferLine', 'stockCount', 'stockCountLine', 'salesOrder', 'salesOrderLine',
  'salesOrderApprovalEvent', 'purchaseOrder', 'purchaseOrderLine',
  'purchaseOrderApprovalEvent', 'purchaseReceipt', 'purchaseReceiptLine',
  'supplierBill', 'supplierBillLine', 'supplierPayment', 'supplierPaymentAllocation',
  'dispatch', 'dispatchLine', 'invoice', 'invoiceLine', 'return', 'returnLine',
  'creditNote', 'creditNoteLine', 'customerPayment', 'customerPaymentAllocation',
] as const;

type TenantRow = Record<string, unknown> & { id: string };
type TenantRowDelegate = {
  findMany(args: {
    where: { tenantId: string };
    orderBy: { id: 'asc' };
    cursor?: { id: string };
    skip?: number;
    take: number;
  }): Promise<TenantRow[]>;
};

export type TenantRecordsArtifact = {
  path: string;
  sizeBytes: number;
  checksum: string;
  counts: Record<string, number>;
  createReadStream: () => ReturnType<typeof createReadStream>;
  dispose: () => Promise<void>;
};

@Injectable()
export class TenantRecordsExportService {
  private readonly batchSize = 500;
  private readonly maxBytes = 512 * 1024 * 1024;

  constructor(private readonly prisma: PrismaService) {}

  async create(tenantId: string, exportJobId: string, generatedAt: Date): Promise<TenantRecordsArtifact> {
    const directory = await mkdtemp(join(tmpdir(), 'ordra-export-'));
    const path = join(directory, 'records.json');
    const file = await open(path, 'wx').catch(async (error: unknown) => {
      await rmdir(directory).catch(() => undefined);
      throw error;
    });
    const hash = createHash('sha256');
    const counts: Record<string, number> = {};
    let sizeBytes = 0;

    const write = async (chunk: string) => {
      const bytes = Buffer.byteLength(chunk, 'utf8');
      if (sizeBytes + bytes > this.maxBytes) {
        throw new Error('Tenant records exceed the 512 MB export limit. No partial file was published.');
      }
      const buffer = Buffer.from(chunk, 'utf8');
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesWritten } = await file.write(buffer, offset, buffer.length - offset);
        if (bytesWritten === 0) throw new Error('Export file write stopped before completion.');
        offset += bytesWritten;
      }
      hash.update(chunk);
      sizeBytes += bytes;
    };

    try {
      await this.prisma.$transaction(async (tx) => {
        const tenant = await tx.tenant.findUnique({
          where: { id: tenantId },
          select: { id: true, name: true, countryCode: true, baseCurrency: true, createdAt: true },
        });
        if (!tenant) throw new Error('Tenant not found for export.');

        await write('{"kind":"TENANT_BUSINESS_RECORDS","schemaVersion":1,');
        await write(`"tenant":${JSON.stringify(tenant)},`);
        await write(`"exportJobId":${JSON.stringify(exportJobId)},`);
        await write(`"generatedAt":${JSON.stringify(generatedAt.toISOString())},`);
        await write('"decimalEncoding":"string","tables":{');

        const delegates = tx as unknown as Record<string, TenantRowDelegate>;
        let firstTable = true;
        for (const model of TENANT_BUSINESS_MODELS) {
          if (!firstTable) await write(',');
          firstTable = false;
          await write(`${JSON.stringify(model)}:[`);
          const delegate = delegates[model];
          if (!delegate?.findMany) throw new Error(`Export model ${model} is unavailable.`);
          let cursor: string | undefined;
          let count = 0;
          while (true) {
            const rows = await delegate.findMany({
              where: { tenantId }, orderBy: { id: 'asc' },
              ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
              take: this.batchSize,
            });
            for (const row of rows) {
              if (count > 0) await write(',');
              await write(JSON.stringify(row));
              count += 1;
            }
            if (rows.length < this.batchSize) break;
            cursor = rows[rows.length - 1]?.id;
            if (!cursor) throw new Error(`Export model ${model} returned a row without an id.`);
          }
          counts[model] = count;
          await write(']');
        }

        const sequences = await tx.documentSequence.findMany({
          where: { tenantId }, orderBy: { documentType: 'asc' },
        });
        const mappings = await tx.financePostingAccountMapping.findMany({
          where: { tenantId }, orderBy: { role: 'asc' },
        });
        counts.documentSequence = sequences.length;
        counts.financePostingAccountMapping = mappings.length;
        await write(`,"documentSequence":${JSON.stringify(sequences)}`);
        await write(`,"financePostingAccountMapping":${JSON.stringify(mappings)}`);
        await write(`},"counts":${JSON.stringify(counts)},`);
        await write('"excludes":["authentication and permissions","audit and platform records","stored file contents","restore instructions"]}');
      }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 300_000 });
      await file.close();
      return {
        path, sizeBytes, checksum: hash.digest('hex'), counts,
        createReadStream: () => createReadStream(path),
        dispose: async () => { await unlink(path); await rmdir(directory); },
      };
    } catch (error) {
      await file.close();
      await unlink(path).catch(() => undefined);
      await rmdir(directory).catch(() => undefined);
      throw error;
    }
  }
}
