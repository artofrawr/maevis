import { firstSentence } from "@maevis/client-runtime/provider-page-text";

import * as Dialog from "../../../components/ui/Dialog";
import { ListRow } from "../../../components/ui/ListRow";

/** Shows all of a message that its row has only one line for, and what can be tried again. */
export function showReason(title: string, reason: string, retry?: () => void) {
  Dialog.alert(title, reason, [
    { text: "Close", style: "cancel" },
    ...(retry === undefined ? [] : [{ text: "Try again", onPress: retry }]),
  ]);
}

/** What went wrong in a section, in one line. Tapping it shows the rest. */
export function ProblemRow({
  title,
  reason,
  retry,
}: {
  readonly title: string;
  readonly reason: string;
  readonly retry?: () => void;
}) {
  return (
    <ListRow
      label={title}
      tone="danger"
      description={firstSentence(reason)}
      oneLine
      onPress={() => showReason(title, reason, retry)}
    />
  );
}
