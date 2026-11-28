import { Suspense } from "react";
import { ImportHistoryPage } from "@/components/import/import-history-page";

export default function Page() {
  return (
    <Suspense fallback={<div className="py-20 text-center text-sm text-muted-foreground">Loading…</div>}>
      <ImportHistoryPage />
    </Suspense>
  );
}
