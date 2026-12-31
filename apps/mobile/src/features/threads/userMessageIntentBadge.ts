import type { resolveUserMessageDelivery } from "@maevis/client-runtime/user-message";
import type { OrchestrationV2UserMessageInputIntent } from "@maevis/contracts/orchestrationV2";

export interface UserMessageIntentBadgePresentation {
  readonly label: string | null;
  readonly problemLabel?: string;
  readonly accessibilityLabel: string;
}

export function resolveUserMessageIntentBadge(
  intent: OrchestrationV2UserMessageInputIntent | undefined,
  delivery: ReturnType<typeof resolveUserMessageDelivery>,
): UserMessageIntentBadgePresentation | null {
  if (delivery === null) return null;
  const label = delivery.isSteer ? "Steer" : null;
  switch (delivery.state) {
    case "failed": {
      const notSent = "Not sent";
      return { label, problemLabel: notSent, accessibilityLabel: notSent };
    }
    case "cancelled":
      return {
        label,
        problemLabel: "Cancelled",
        accessibilityLabel:
          "Stopped before the agent confirmed reading this. It may not have been delivered.",
      };
    case "unread":
      return {
        label: "Steer · waiting to be read",
        accessibilityLabel:
          "Steer waiting for the agent to read it after the running command finishes",
      };
    case "delivered":
      return {
        label,
        accessibilityLabel:
          intent === "promoted_queued_to_steer"
            ? "Originally queued, then promoted to steer the active turn"
            : "Steered the active turn",
      };
  }
}
