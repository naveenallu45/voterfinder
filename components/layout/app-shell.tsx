import { Sidebar } from "@/components/layout/sidebar";
import { VotersBootGate } from "@/components/layout/voters-boot-gate";

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <VotersBootGate>
      <div className="min-h-screen bg-[#fafafa] lg:flex">
        <Sidebar />
        <main className="min-w-0 flex-1">
          <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
            {children}
          </div>
        </main>
      </div>
    </VotersBootGate>
  );
}
