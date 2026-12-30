import { splitFilePathPosition } from "@maevis/shared/fileLinks";
import { type M, msg } from "gt-react";

import type { MarkdownFileLinkMeta } from "../../markdown-links";

export function hasMarkdownFilePrimaryAction(input: {
  canOpenInEditor: boolean;
  canOpenInPanel: boolean;
  canOpenMedia?: boolean;
}): boolean {
  return input.canOpenInEditor || input.canOpenInPanel || input.canOpenMedia === true;
}

export function markdownFileCopyMenuItems(
  {
    targetPath,
    workspaceRelativePath,
  }: Pick<MarkdownFileLinkMeta, "targetPath" | "workspaceRelativePath">,
  m: M,
) {
  const items = [
    {
      id: "copy-full",
      label: m(msg("Copy full path")),
      value: targetPath,
      title: m(msg("Full path")),
    },
  ];
  if (workspaceRelativePath !== null) {
    const position = targetPath.slice(splitFilePathPosition(targetPath).path.length);
    items.unshift({
      id: "copy-relative",
      label: m(msg("Copy relative path")),
      value: `${workspaceRelativePath}${position}`,
      title: m(msg("Relative path")),
    });
  }
  return items;
}
