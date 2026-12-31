import {
  THREAD_LIST_SETTLED_PAGE_COUNT,
  type ThreadListRowItem as SharedThreadListRowItem,
  type ThreadListVariant,
} from "@maevis/client-runtime/state/thread-list";
import {
  resolveSnoozePresets,
  type SnoozePreset,
} from "@maevis/client-runtime/state/thread-settled";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import type { SnoozePresetSetting } from "@maevis/contracts/settings";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";

export type ThreadListRowItem = SharedThreadListRowItem<PendingNewTask>;

export function isThreadListRowItem(value: { readonly type: string }): value is ThreadListRowItem {
  return (
    value.type === "list-thread" ||
    value.type === "list-group" ||
    value.type === "list-pending" ||
    value.type === "list-project-folder" ||
    value.type === "list-project-folder-more" ||
    value.type === "list-working-shelf" ||
    value.type === "list-snoozed-shelf" ||
    value.type === "list-settled-shelf"
  );
}

export function resolveThreadListSnoozePresetsByEnvironment(
  presetsByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePresetSetting> | undefined>,
  now: string,
  // Keep the memo keyed to the catalog even if its resolver retains its identity.
  _locale: string,
): ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePreset>> {
  const bySettings = new Map<
    ReadonlyArray<SnoozePresetSetting> | undefined,
    ReadonlyArray<SnoozePreset>
  >();
  const date = new Date(now);
  return new Map(
    Array.from(presetsByEnvironment, ([environmentId, settings]) => {
      let presets = bySettings.get(settings);
      if (!presets) {
        presets = resolveSnoozePresets(date, settings ? { presets: settings } : {});
        bySettings.set(settings, presets);
      }
      return [environmentId, presets];
    }),
  );
}

export function threadListShowMoreAccessibilityLabel(hiddenCount: number): string {
  return `Show ${Math.min(hiddenCount, THREAD_LIST_SETTLED_PAGE_COUNT)} more settled ${Math.min(hiddenCount, THREAD_LIST_SETTLED_PAGE_COUNT) === 1 ? "thread" : "threads"}`;
}

export function threadListRowAccessibilityLabel(input: {
  readonly title: string;
  readonly variant: ThreadListVariant;
  readonly woke: boolean;
  readonly statusLabel: string | undefined;
  readonly timeLabel: string;
  readonly snoozeWakeLabel: string | undefined;
  readonly providerNameLabel: string | null;
  readonly hasQueuedMessages: boolean;
  readonly regeneratingTitle: boolean;
}): string {
  // Mirrors the row's meta line: a card shows Woke, else its status, else the time.
  const meta =
    input.variant === "slim"
      ? (input.snoozeWakeLabel ?? input.timeLabel)
      : input.woke
        ? "Woke"
        : (input.statusLabel ?? input.timeLabel);
  // Leaves out empty parts, such as a ready row's time label while its Done is hidden.
  return [
    input.title,
    meta,
    input.providerNameLabel,
    input.hasQueuedMessages ? "messages queued to send" : null,
    input.regeneratingTitle ? "regenerating title" : null,
  ]
    .filter(Boolean)
    .join(", ");
}
