import { secretRequestPrivacyNote } from "@maevis/client-runtime/secret-request";
import { LockIcon } from "lucide-react";
import { ContextChip, ContextChipLabel } from "../ContextChip";

export function SavedSecretChip({ name, copyMarkdown }: { name: string; copyMarkdown?: string }) {
  return (
    <ContextChip
      data-markdown-copy={copyMarkdown}
      className={copyMarkdown ? "select-all" : undefined}
      title={secretRequestPrivacyNote({ delivery: "file" })}
    >
      <LockIcon aria-hidden className="text-success" />
      <ContextChipLabel>{name}</ContextChipLabel>
    </ContextChip>
  );
}
