import type { UsageProviderKind } from "@maevis/contracts/usage";

export function providerColors(scheme: "light" | "dark"): Record<UsageProviderKind, string> {
  return {
    claude: "#d97757",
    codex: scheme === "dark" ? "#e6e6e6" : "#3c3c43",
    opencode: "#5b9bbd",
  };
}
