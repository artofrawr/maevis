import type { HostPressureAgent } from "@maevis/contracts/resourceTelemetry";
import { formatBytes } from "@maevis/shared/formatBytes";

/** Memory or cores, whichever the server ranked agents by. */
export function hostPressureAgentUsage(
  agent: HostPressureAgent,
  rankedBy: "memory" | "cpu",
): string {
  return rankedBy === "memory" || agent.cpuCores === null
    ? formatBytes(agent.memoryBytes)
    : `${agent.cpuCores} ${agent.cpuCores === 1 ? "core" : "cores"}`;
}
