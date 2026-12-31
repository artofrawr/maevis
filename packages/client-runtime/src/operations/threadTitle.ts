import type { ChatAttachment } from "@maevis/contracts/chatAttachment";
import { assistantCitationsToPlainText } from "@maevis/shared/assistantCitations";
import { replaceComposerContextReferences } from "@maevis/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@maevis/shared/composerInlineTokens";
import { voiceMessageDuration } from "@maevis/shared/speech";
import { truncate } from "@maevis/shared/String";

import { composerModelMentionsToPlainText } from "../composerModelMentions.ts";

export interface ThreadTitleSeedInput {
  readonly text: string;
  readonly attachments: ReadonlyArray<
    Pick<ChatAttachment, "type" | "name" | "sizeBytes" | "mimeType">
  >;
  readonly fallbackLabels?: ReadonlyArray<string | null | undefined>;
}

function normalizeTitleSeed(value: string): string {
  // Mentioned macOS paths can be NFD; titles show them composed.
  return assistantCitationsToPlainText(value).trim().replace(/\s+/gu, " ").normalize("NFC");
}

function attachedImagesTitle(count: number): string {
  return count === 1 ? "Attached image" : "Attached images";
}

export function threadTitleTextFromPrompt(value: string): string {
  const imageIds = new Set<string>();
  const prose = replaceComposerContextReferences(value, (reference) => {
    if (reference.kind === "image") {
      imageIds.add(reference.contextId);
      return "";
    }
    return reference.label;
  });
  return (
    normalizeTitleSeed(
      composerModelMentionsToPlainText(
        composerFileLinksToPlainText(prose),
        (_source, { model }) => model,
      ),
    ) || (imageIds.size > 0 ? attachedImagesTitle(imageIds.size) : "")
  );
}

export function deriveThreadTitleSeed(input: ThreadTitleSeedInput): string {
  const text = threadTitleTextFromPrompt(input.text);
  if (text.length > 0) {
    return truncate(text);
  }

  const images = input.attachments.filter((attachment) => attachment.type === "image");
  if (images.length > 0) {
    return attachedImagesTitle(images.length);
  }

  const first = input.attachments[0];
  if (first && voiceMessageDuration(first) !== null) return "Voice";
  const attachmentName = normalizeTitleSeed(first?.name ?? "");
  if (attachmentName.length > 0) {
    return truncate(`File: ${attachmentName}`);
  }

  for (const label of input.fallbackLabels ?? []) {
    const normalized = normalizeTitleSeed(label ?? "");
    if (normalized.length > 0) {
      return truncate(normalized);
    }
  }

  return "New thread";
}
