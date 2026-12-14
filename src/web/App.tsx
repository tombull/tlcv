import { useCallback, useEffect, useState } from "react";
import type { LlmStatus } from "../core/llm/types";
import type { VaultSummary } from "../core/vault/repository";
import type { LlmUsageSummary } from "../shared/schemas";
import { NavBar } from "./components/NavBar";
import { UsageDrawer } from "./components/UsageDrawer";
import {
  fetchHealth,
  fetchLlmStatus,
  fetchLlmUsage,
  fetchVaultSummary,
} from "./lib/api";
import { useRoute } from "./lib/router";
import { BrainDumpPage } from "./pages/BrainDumpPage";
import { GeneratePage } from "./pages/GeneratePage";
import { InterviewerPage } from "./pages/InterviewerPage";
import { RulesetsPage } from "./pages/RulesetsPage";
import { TemplatePreviewPage } from "./pages/TemplatePreviewPage";
import { VaultPage } from "./pages/VaultPage";

export function App() {
  const { pathname, navigate } = useRoute();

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

  const intakeLlmStatus = llmStatus?.roles.intake ?? null;

  let content: React.ReactNode;
  if (pathname.startsWith("/preview")) {
    content = <TemplatePreviewPage />;
  } else if (pathname.startsWith("/generate")) {
    content = (
      <GeneratePage
        llmStatus={llmStatus}
        onNavigate={navigate}
        onUsageRecorded={() => void refreshMonthUsage()}
      />
    );
  } else if (pathname.startsWith("/rulesets")) {
    content = (
      <RulesetsPage onVaultChanged={() => void refreshVaultSummary()} />
    );
  } else if (pathname.startsWith("/intake/brain-dump")) {
    content = (
      <BrainDumpPage
        llmStatus={intakeLlmStatus}
        onVaultChanged={() => void refreshVaultSummary()}
        onUsageRecorded={() => void refreshMonthUsage()}
      />
    );
  } else if (pathname.startsWith("/intake/interviewer")) {
    content = (
      <InterviewerPage
        llmStatus={intakeLlmStatus}
        onVaultChanged={() => void refreshVaultSummary()}
        onUsageRecorded={() => void refreshMonthUsage()}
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
