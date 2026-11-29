import { memo } from "react";
import Link from "next/link";
import { User } from "lucide-react";
import { voterImageUrl } from "@/lib/utils/image-url";

export type VoterCardData = {
  id: string;
  voterId: string | null;
  name: string | null;
  englishName?: string | null;
  relativeName?: string | null;
  englishRelativeName?: string | null;
  relationType?: string | null;
  wardNumber: string | null;
  partNumber?: string | null;
  serialNumber?: string | null;
  sourcePage?: number | null;
  houseNumber: string | null;
  age: number | null;
  gender: string | null;
  assemblyConstituency?: string | null;
  imagePath: string | null;
};

function relationLabel(relationType?: string | null): string {
  switch ((relationType || "").toLowerCase()) {
    case "father":
      return "Father's name";
    case "mother":
      return "Mother's name";
    case "husband":
      return "Husband's name";
    default:
      return "Relative name";
  }
}

function Row({ label, value }: { label: string; value?: string | number | null }) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <p className="break-words text-sm leading-snug text-foreground">
      <span className="font-medium text-muted-foreground">{label}: </span>
      {value}
    </p>
  );
}

function NameBlock({
  label,
  telugu,
  english,
  emphasize = false,
}: {
  label: string;
  telugu?: string | null;
  english?: string | null;
  emphasize?: boolean;
}) {
  if (!telugu && !english) return null;
  return (
    <div className="min-w-0 space-y-0.5">
      {telugu ? (
        <p
          className={`break-words leading-snug ${emphasize ? "text-base font-semibold text-foreground" : "text-sm text-foreground"}`}
        >
          <span className="font-medium text-muted-foreground">{label}: </span>
          {telugu}
        </p>
      ) : null}
      {english ? (
        <p className="break-words text-xs capitalize leading-snug text-muted-foreground">
          <span className="font-medium">English: </span>
          {english}
        </p>
      ) : !telugu ? (
        <p
          className={`break-words capitalize leading-snug ${emphasize ? "text-base font-semibold text-foreground" : "text-sm text-foreground"}`}
        >
          <span className="font-medium text-muted-foreground">{label}: </span>
          {english}
        </p>
      ) : null}
    </div>
  );
}

export const VoterCard = memo(function VoterCard({
  voter,
}: {
  voter: VoterCardData;
}) {
  const src = voterImageUrl(voter.imagePath, voter.id);

  return (
    <Link
      href={`/voters/${voter.id}`}
      className="flex gap-3 rounded-2xl border border-border bg-white p-3 transition hover:border-gray-300 hover:shadow-sm sm:gap-4 sm:p-4"
      style={{ contentVisibility: "auto", containIntrinsicSize: "auto 140px" }}
    >
      <div className="h-28 w-20 shrink-0 overflow-hidden rounded-xl border border-border bg-muted sm:h-24">
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={src}
            alt=""
            className="h-full w-full object-cover"
            loading="lazy"
            decoding="async"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-muted-foreground">
            <User className="h-6 w-6" />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <NameBlock
          label="Name"
          telugu={voter.name || "Unnamed voter"}
          english={voter.englishName}
          emphasize
        />
        <NameBlock
          label={relationLabel(voter.relationType)}
          telugu={voter.relativeName}
          english={voter.englishRelativeName}
        />
        <Row label="Voter ID" value={voter.voterId} />
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-0.5 text-sm text-foreground sm:flex sm:flex-wrap sm:gap-x-4">
          {voter.gender ? (
            <span className="break-words">
              <span className="font-medium text-muted-foreground">Gender: </span>
              {voter.gender}
            </span>
          ) : null}
          {voter.wardNumber ? (
            <span className="break-words">
              <span className="font-medium text-muted-foreground">Ward: </span>
              {voter.wardNumber}
            </span>
          ) : null}
          {voter.sourcePage != null ? (
            <span className="break-words">
              <span className="font-medium text-muted-foreground">Page: </span>
              {voter.sourcePage}
            </span>
          ) : null}
          {voter.serialNumber ? (
            <span className="break-words">
              <span className="font-medium text-muted-foreground">Order no: </span>
              {voter.serialNumber}
            </span>
          ) : null}
        </div>
      </div>
    </Link>
  );
});
