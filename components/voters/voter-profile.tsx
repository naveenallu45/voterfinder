"use client";

import Link from "next/link";
import { ArrowLeft, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { voterImageUrl } from "@/lib/utils/image-url";

type Voter = {
  id: string;
  voterId: string | null;
  name: string | null;
  englishName?: string | null;
  relativeName: string | null;
  englishRelativeName?: string | null;
  relationType: string | null;
  houseNumber: string | null;
  age: number | null;
  gender: string | null;
  wardNumber: string | null;
  partNumber: string | null;
  serialNumber: string | null;
  address: string | null;
  assemblyConstituency: string | null;
  imagePath: string | null;
  faceStatus: string;
  faceError: string | null;
  sourcePdf: string | null;
  sourcePage: number | null;
  rawExtractedData: unknown;
};

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <div className="border-b border-border py-3 last:border-b-0">
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-medium text-foreground">{value}</p>
    </div>
  );
}

export function VoterProfile({ voter }: { voter: Voter }) {
  const src = voterImageUrl(voter.imagePath, voter.id);
  const raw =
    voter.rawExtractedData && typeof voter.rawExtractedData === "object"
      ? (voter.rawExtractedData as Record<string, unknown>)
      : null;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Link href="/">
          <Button variant="secondary" size="sm">
            <ArrowLeft className="h-4 w-4" />
            Back
          </Button>
        </Link>
      </div>

      <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
        <div className="overflow-hidden rounded-2xl border border-border bg-white">
          <div className="aspect-[3/4] bg-muted">
            {src ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={src} alt={voter.name || "Voter"} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full items-center justify-center text-muted-foreground">
                <User className="h-10 w-10" />
              </div>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-white p-5">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">
              {voter.name || "Unnamed voter"}
            </h1>
            {voter.faceStatus ? (
              <Badge tone="neutral">{voter.faceStatus.replaceAll("_", " ")}</Badge>
            ) : null}
          </div>
          {voter.englishName ? (
            <p className="mb-4 text-base capitalize text-muted-foreground">{voter.englishName}</p>
          ) : null}

          <Field label="Voter ID / EPIC" value={voter.voterId} />
          <Field label="Ward" value={voter.wardNumber} />
          <Field label="House number" value={voter.houseNumber} />
          <Field label="Age" value={voter.age} />
          <Field label="Gender" value={voter.gender} />
          <Field
            label="Relative name"
            value={
              voter.relativeName
                ? voter.englishRelativeName
                  ? `${voter.relativeName} (${voter.englishRelativeName})`
                  : voter.relativeName
                : null
            }
          />
          <Field label="Relation type" value={voter.relationType} />
          <Field label="Address" value={voter.address} />
          <Field label="Assembly constituency" value={voter.assemblyConstituency} />
          <Field label="Part number" value={voter.partNumber} />
          <Field label="Serial number" value={voter.serialNumber} />
          <Field label="Source PDF" value={voter.sourcePdf} />
          <Field label="Source page" value={voter.sourcePage} />
          <Field label="Face processing note" value={voter.faceError} />

          {raw && Object.keys(raw).length > 0 ? (
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-medium text-muted-foreground">
                Additional extracted data
              </summary>
              <pre className="mt-3 overflow-auto rounded-xl bg-muted p-3 text-xs">
                {JSON.stringify(raw, null, 2)}
              </pre>
            </details>
          ) : null}
        </div>
      </div>
    </div>
  );
}
