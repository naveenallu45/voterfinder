import Link from "next/link";
import { User } from "lucide-react";
import { voterImageUrl } from "@/lib/utils/image-url";

export type VoterCardData = {
  id: string;
  voterId: string | null;
  name: string | null;
  englishName?: string | null;
  wardNumber: string | null;
  houseNumber: string | null;
  age: number | null;
  gender: string | null;
  imagePath: string | null;
};

export function VoterCard({ voter }: { voter: VoterCardData }) {
  const src = voterImageUrl(voter.imagePath, voter.id);
  return (
    <Link
      href={`/voters/${voter.id}`}
      className="flex gap-4 rounded-2xl border border-border bg-white p-4 transition hover:border-gray-300 hover:shadow-sm"
    >
      <div className="h-20 w-16 shrink-0 overflow-hidden rounded-xl border border-border bg-muted">
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-muted-foreground">
            <User className="h-6 w-6" />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-base font-semibold text-foreground">
          {voter.name || "Unnamed voter"}
        </h3>
        {voter.englishName ? (
          <p className="mt-0.5 truncate text-sm capitalize text-muted-foreground">
            {voter.englishName}
          </p>
        ) : null}
        <p className="mt-1 truncate text-sm text-muted-foreground">
          {voter.voterId || "No voter ID"}
        </p>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {voter.wardNumber ? <span>Ward {voter.wardNumber}</span> : null}
          {voter.houseNumber ? <span>H.No {voter.houseNumber}</span> : null}
          {voter.age != null ? <span>Age {voter.age}</span> : null}
          {voter.gender ? <span>{voter.gender}</span> : null}
        </div>
      </div>
    </Link>
  );
}
