import type { PullRequestStack } from "@maevis/contracts/pullRequest";

export function pullRequestStackView(
  query: {
    data: PullRequestStack | null;
    isSuccess: boolean;
    isPending: boolean;
    error: string | null;
  },
  saved: PullRequestStack | null,
) {
  const data = query.isSuccess ? query.data : (query.data ?? saved);
  return {
    data,
    // A settled read: one still out may be showing an answer restored from the device.
    isFresh: query.isSuccess && !query.isPending,
    notice:
      data === null
        ? null
        : query.error
          ? "Stack data may be stale. We couldn’t refresh it."
          : !query.isSuccess || query.isPending
            ? "Refreshing stack… Showing saved data."
            : null,
  };
}
