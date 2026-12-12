import { useCallback, useEffect, useState } from "react";
import type { LlmStatus } from "../core/llm/types";
import type { VaultSummary } from "../core/vault/repository";
import type { LlmUsageSummary } from "../shared/schemas";
import { LlmStatusBanner } from "./components/LlmStatusBanner";
import { NavBar } from "./components/NavBar";
import { UsageDrawer } from "./components/UsageDrawer";
import {
  fetchHealth,
  fetchLlmStatus,
  fetchLlmUsage,
  fetchVaultSummary,
} from "./lib/api";
import { useRoute } from "./lib/router";
import { TemplatePreviewPage } from "./pages/TemplatePreviewPage";
import { VaultPage } from "./pages/VaultPage";

function IntakePlaceholder({
  title,
  description,
  llmStatus,
  refineTarget,
}: {
  title: string;
  description: string;
  llmStatus: LlmStatus | null;
  refineTarget?: string | null;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-slate-100 p-6">
      <div className="mx-auto w-full max-w-3xl space-y-4">
        <LlmStatusBanner status={llmStatus?.roles.intake ?? null} />

        <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-xs">
          <h1 className="text-base font-semibold text-slate-900">{title}</h1>
          <p className="mt-1.5 text-sm text-slate-600">{description}</p>
          {refineTarget && (
            <p className="mt-3 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
              Requested refinement target:{" "}
              <code className="font-mono font-semibold">{refineTarget}</code>
            </p>
          )}
          <p className="mt-4 text-xs text-slate-500">
            This intake workflow is wired up in Milestone 6.
          </p>
        </div>
      </div>
    </div>
  );
}

export function App() {
  const { pathname, searchParams, navigate } = useRoute();

  const [dataDir, setDataDir] = useState<string | null>(null);
  const [vaultSummary, setVaultSummary] = useState<VaultSummary | null>(null);
  const [llmStatus, setLlmStatus] = useState<LlmStatus | null>(null);
  const [monthUsage, setMonthUsage] = useState<LlmUsageSummary | null>(null);
  const [usageDrawerOpen, setUsageDrawerOpen] = useState(false);
  const [usageRefreshKey, setUsageRefreshKey] = useState(0);

  const refreshVaultSummary = useCallback(async () => {
    try {
      const summary = await fetchVaultSummary();
      setVaultSummary(summary);
    } catch {
      // Non-fatal: page-level views display their own errors if API is unreachable
    }
  }, []);

  const refreshMonthUsage = useCallback(async () => {
    try {
      const usage = await fetchLlmUsage("month");
      setMonthUsage(usage);
    } catch {
      // Non-fatal
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    void (async () => {
      const [healthRes, summaryRes, statusRes, usageRes] =
        await Promise.allSettled([
          fetchHealth(controller.signal),
          fetchVaultSummary(controller.signal),
          fetchLlmStatus(controller.signal),
          fetchLlmUsage("month", controller.signal),
        ]);

      if (controller.signal.aborted) {
        return;
      }
      if (healthRes.status === "fulfilled") {
        setDataDir(healthRes.value.dataDir);
      }
      if (summaryRes.status === "fulfilled") {
        setVaultSummary(summaryRes.value);
      }
      if (statusRes.status === "fulfilled") {
        setLlmStatus(statusRes.value);
      }
      if (usageRes.status === "fulfilled") {
        setMonthUsage(usageRes.value);
      }
    })();

    return () => controller.abort();
  }, []);

  const handleOpenUsage = useCallback(() => {
    setUsageRefreshKey((k) => k + 1);
    setUsageDrawerOpen(true);
    void refreshMonthUsage();
  }, [refreshMonthUsage]);

  const handleCloseUsage = useCallback(() => {
    setUsageDrawerOpen(false);
    void refreshMonthUsage();
  }, [refreshMonthUsage]);

  let content: React.ReactNode;
  if (pathname.startsWith("/preview")) {
    content = <TemplatePreviewPage />;
  } else if (pathname.startsWith("/intake/brain-dump")) {
    content = (
      <IntakePlaceholder
        title="Brain-Dump Intake"
        description="Paste raw career notes, old CVs, or drop Markdown/text files to extract structured vault drafts with diff review."
        llmStatus={llmStatus}
      />
    );
  } else if (pathname.startsWith("/intake/interviewer")) {
    content = (
      <IntakePlaceholder
        title="Career Interviewer"
        description="Interactive interview to capture new roles and anecdotes or refine incomplete vault entries into concrete, quantified career records."
        llmStatus={llmStatus}
        refineTarget={searchParams.get("refine")}
      />
    );
  } else {
    content = <VaultPage onVaultChanged={() => void refreshVaultSummary()} />;
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-100 text-slate-900">
      <NavBar
        pathname={pathname}
        onNavigate={navigate}
        dataDir={dataDir}
        vaultSummary={vaultSummary}
        monthUsage={monthUsage}
        onOpenUsage={handleOpenUsage}
      />

      {content}

      <UsageDrawer
        open={usageDrawerOpen}
        onClose={handleCloseUsage}
        refreshKey={usageRefreshKey}
      />
    </div>
  );
}
