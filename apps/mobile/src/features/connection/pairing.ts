const MOBILE_PAIRING_URL_PARAM = "pairingUrl";
const MOBILE_PAIRING_DEEP_LINK_PROTOCOLS = new Set([
  "maevis:",
  "maevis-dev:",
  "maevis-preview:",
  "maevisnitro:",
  "maevisnitro-dev:",
]);

export function extractPairingUrlFromQrPayload(payload: string): string {
  const trimmed = payload.trim();
  try {
    const url = new URL(trimmed);
    if (MOBILE_PAIRING_DEEP_LINK_PROTOCOLS.has(url.protocol)) {
      const pairingUrl = url.searchParams.get(MOBILE_PAIRING_URL_PARAM)?.trim() ?? "";
      if (pairingUrl.length > 0) {
        return pairingUrl;
      }
    }
  } catch {}

  return trimmed;
}
