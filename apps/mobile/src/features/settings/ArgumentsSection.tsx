import {
  type ArgumentRow,
  editArgumentRow,
  newArgumentRow,
} from "@maevis/client-runtime/argument-rows";
import { useState } from "react";

import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { SettingsSection } from "./components/SettingsSection";

/** A command's arguments, one row each. */
export function ArgumentsSection(props: {
  readonly rows: ReadonlyArray<ArgumentRow>;
  readonly managedReason?: string | undefined;
  readonly locked: boolean;
  readonly onChange: (rows: ReadonlyArray<ArgumentRow>) => void;
}) {
  const { rows, managedReason } = props;
  const [addedId, setAddedId] = useState<string | null>(null);
  const locked = props.locked || managedReason !== undefined;
  const hint = "One per row, in order. Each is passed exactly as written, so leave out quotes.";
  return (
    <SettingsSection
      title="Arguments"
      footer={managedReason === undefined ? hint : `${hint}\n${managedReason}`}
      separated
    >
      {rows.map((row, index) => (
        <ListInputRow
          key={row.id}
          accessibilityLabel={`Argument ${index + 1}`}
          value={row.value}
          keyboard="verbatim"
          autoFocus={row.id === addedId}
          disabled={locked}
          remove={{
            label: `Remove argument ${index + 1}`,
            onPress: () => props.onChange(rows.filter(({ id }) => id !== row.id)),
          }}
          onChangeText={(text) => {
            const next = editArgumentRow(rows, row.id, text);
            if (next.focus !== null) setAddedId(next.focus);
            props.onChange(next.rows);
          }}
        />
      ))}
      <ListActionRow
        icon="plus"
        label="Add argument"
        disabled={locked}
        onPress={() => {
          const added = newArgumentRow();
          setAddedId(added.id);
          props.onChange([...rows, added]);
        }}
      />
    </SettingsSection>
  );
}
