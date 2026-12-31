import { AppText as Text } from "../../components/ui/AppText";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";

export function ConnectionTraceId({ traceId }: { readonly traceId: string }) {
  const copy = () => copyTextWithHaptic(traceId, { target: "connection-trace-id" });
  return (
    <>
      {" "}
      Trace ID:{" "}
      <Text
        accessibilityHint="Copies the trace ID"
        accessibilityLabel={`Copy trace ID ${traceId}`}
        accessibilityRole="button"
        accessibilityActions={[{ name: "activate", label: "Copy trace ID" }]}
        onAccessibilityAction={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.actionName === "activate") copy();
        }}
        className="text-foreground-muted underline decoration-dotted"
        onPress={(event) => {
          event.stopPropagation();
          copy();
        }}
      >
        {traceId}
      </Text>
    </>
  );
}
