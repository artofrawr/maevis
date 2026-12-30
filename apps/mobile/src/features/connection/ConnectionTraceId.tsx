import { useGT } from "gt-react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";

export function ConnectionTraceId({ traceId }: { readonly traceId: string }) {
  const gt = useGT();
  const copy = () => copyTextWithHaptic(traceId, { target: "connection-trace-id" });
  return (
    <>
      {" "}
      {gt`Trace ID:`}{" "}
      <Text
        accessibilityHint={gt`Copies the trace ID`}
        accessibilityLabel={gt`Copy trace ID ${{ traceId }}`}
        accessibilityRole="button"
        accessibilityActions={[{ name: "activate", label: gt`Copy trace ID` }]}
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
