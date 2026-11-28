import { notFound } from "next/navigation";
import { config } from "@/lib/config";
import { getVoterById } from "@/lib/services/voters";
import { VoterProfile } from "@/components/voters/voter-profile";

type Props = { params: Promise<{ id: string }> };

export default async function VoterPage({ params }: Props) {
  if (!config.hasDatabase) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
        DATABASE_URL is not configured. Add it to your .env file.
      </div>
    );
  }

  const { id } = await params;
  const voter = await getVoterById(id);
  if (!voter) notFound();

  return <VoterProfile voter={voter} />;
}
