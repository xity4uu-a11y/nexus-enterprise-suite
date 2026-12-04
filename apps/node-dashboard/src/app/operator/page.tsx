"use client";

import { useState } from "react";
import { Dashboard } from "@/components/Dashboard";
import { LoginPage } from "@/components/LoginPage";
import type { NodeOperatorStats, OperatorAuthSession } from "@/lib/api";

export default function OperatorConsolePage() {
  const [authState, setAuthState] = useState<{
    session: OperatorAuthSession;
    stats: NodeOperatorStats;
  } | null>(null);

  if (!authState) {
    return <LoginPage onAuthenticated={(payload) => setAuthState(payload)} />;
  }

  return (
    <Dashboard
      session={authState.session}
      initialStats={authState.stats}
      onLogout={() => setAuthState(null)}
    />
  );
}
