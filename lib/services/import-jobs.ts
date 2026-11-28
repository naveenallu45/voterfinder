import { prisma } from "@/lib/db/prisma";
import { ImportStatus } from "@prisma/client";
import {
  ensureStorageLayout,
  materializeToTemp,
  savePdf,
} from "@/lib/storage/service";
import { processImportJobViaPython } from "@/lib/services/face-client";
import { sanitizeOriginalFileName } from "@/lib/validators/common";
import { promises as fs } from "fs";

export async function createImportJob(params: {
  buffer: Buffer;
  fileName: string;
}) {
  await ensureStorageLayout();
  const safeName = sanitizeOriginalFileName(params.fileName);
  const saved = await savePdf(params.buffer, safeName);

  const job = await prisma.importJob.create({
    data: {
      fileName: safeName,
      filePath: saved.storageKey,
      fileSizeBytes: BigInt(params.buffer.length),
      status: ImportStatus.QUEUED,
    },
  });

  void startImportProcessing(job.id, saved.storageKey);

  return job;
}

export async function startImportProcessing(jobId: string, storageKey: string) {
  try {
    await prisma.importJob.update({
      where: { id: jobId },
      data: {
        status: ImportStatus.PROCESSING,
        startedAt: new Date(),
        progressPercent: 1,
      },
    });

    // Python needs a local path. Do NOT delete this temp file here — the
    // import runs in a background thread and will remove it when finished.
    const tempPdf = await materializeToTemp(storageKey, pathBasename(storageKey));
    const result = await processImportJobViaPython(jobId, tempPdf);

    if (!result.ok) {
      await fs.unlink(tempPdf).catch(() => undefined);
      await prisma.importJob.update({
        where: { id: jobId },
        data: {
          status: ImportStatus.FAILED,
          errorSummary: result.error,
          completedAt: new Date(),
        },
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Import failed";
    await prisma.importJob.update({
      where: { id: jobId },
      data: {
        status: ImportStatus.FAILED,
        errorSummary: message,
        completedAt: new Date(),
      },
    });
  }
}

function pathBasename(key: string): string {
  const parts = key.split("/");
  return parts[parts.length - 1] || "upload.pdf";
}

export async function getImportJob(id: string) {
  return prisma.importJob.findUnique({
    where: { id },
    include: {
      _count: { select: { errors: true } },
    },
  });
}

export async function listImportHistory(page = 1, limit = 20) {
  const [total, items] = await Promise.all([
    prisma.importJob.count(),
    prisma.importJob.findMany({
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);
  return {
    items: items.map(serializeImportJob),
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

export async function getImportErrors(jobId: string, page = 1, limit = 50) {
  const [total, items] = await Promise.all([
    prisma.importError.count({ where: { importJobId: jobId } }),
    prisma.importError.findMany({
      where: { importJobId: jobId },
      orderBy: { createdAt: "asc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);
  return { items, total, page, limit };
}

export function serializeImportJob<T extends { fileSizeBytes: bigint }>(job: T) {
  return {
    ...job,
    fileSizeBytes: job.fileSizeBytes.toString(),
  };
}
