export function zipDownloadTimeLeft(input: {
  readonly receivedBytes: number;
  readonly totalBytes: number;
  readonly elapsedMs: number;
}) {
  if (input.receivedBytes <= 0 || input.totalBytes <= input.receivedBytes || input.elapsedMs < 1000)
    return null;
  const seconds = Math.ceil(
    ((input.totalBytes - input.receivedBytes) * input.elapsedMs) / input.receivedBytes / 1000,
  );
  return seconds < 60
    ? `About ${seconds} ${seconds === 1 ? "second" : "seconds"} left`
    : `About ${Math.ceil(seconds / 60)} ${Math.ceil(seconds / 60) === 1 ? "minute" : "minutes"} left`;
}
