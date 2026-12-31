import type { OrchestrationV2TurnItem } from "@maevis/contracts/orchestrationV2";
import type { UserInputAttachmentAnswerPayload } from "@maevis/contracts/providerPolicy";
import { questionAnswerEntries } from "@maevis/shared/questionAnswers";

export function userInputRequestQuestions(item: OrchestrationV2TurnItem | undefined) {
  return item?.type === "user_input_request" ? item.questions : undefined;
}

export function getQuestionAnswerHistory(
  answer: UserInputAttachmentAnswerPayload,
  questions: ReturnType<typeof userInputRequestQuestions>,
) {
  const entries = questionAnswerEntries(answer, questions);
  const preview =
    entries
      .map((entry) => entry.text)
      .filter(Boolean)
      .join(" · ") ||
    entries.flatMap((entry) => entry.attachments.map((file) => file.name)).join(", ");
  return { entries, preview: preview.replace(/\s+/g, " ").trim() };
}

export function getQuestionTextPreview(answer: UserInputAttachmentAnswerPayload): string {
  return Object.values(answer.questionTextById ?? {})
    .map((text) => text.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" · ");
}
