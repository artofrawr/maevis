// oxlint-disable effecttsgo/global-timers -- This package runs outside Effect, in plain callbacks; every timer is cleared with its connection.
// oxlint-disable effecttsgo/extends-native-error -- Callers outside Effect catch these as ordinary errors.
import { toBase64 } from "./bytes.ts";
import type { RosterEntry } from "./roster.ts";

export const RELAY_PROTOCOL = "maevis.relay.v1";
const TOKEN_PROTOCOL = "maevis.token.";

export interface RelayMachine {
  readonly id: string;
  readonly name: string;
  readonly publicKey: string;
  readonly createdAt: number;
  readonly lastSeen: number;
  readonly online: boolean;
  /** From `machineProof`, when the machine enrolled with a join link. */
  readonly proof?: string;
}

export interface RelayDevice {
  readonly id: string;
  readonly name: string;
  readonly publicKey: string;
  readonly signKey: string;
  readonly createdAt: number;
  readonly lastSeen: number;
}

export class RelayRequestError extends Error {
  override readonly name = "RelayRequestError";
  /** 0 when the relay didn't answer. */
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const REQUEST_TIMEOUT_MS = 15_000;

/** The relay's HTTP API. */
export class RelayApi {
  readonly url: string;
  private readonly token: string;
  private readonly fetchFn: typeof globalThis.fetch;

  constructor(url: string, token: string, fetchFn: typeof globalThis.fetch) {
    this.url = url;
    this.token = token;
    this.fetchFn = fetchFn;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let response: Response;
    let raw: string;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
    try {
      const fetchFn = this.fetchFn;
      response = await fetchFn(`${this.url}${path}`, {
        method,
        headers: {
          ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: abort.signal,
      });
      raw = await response.text();
    } catch {
      throw new RelayRequestError(0, `${this.url} didn't answer`);
    } finally {
      clearTimeout(timer);
    }
    let parsed: unknown;
    try {
      parsed = raw === "" ? null : JSON.parse(raw);
    } catch {
      throw new RelayRequestError(response.status, `${this.url} is not a maevis relay`);
    }
    if (!response.ok) {
      const detail = (parsed as { readonly error?: unknown } | null)?.error;
      throw new RelayRequestError(
        response.status,
        typeof detail === "string" ? detail : `the relay answered ${response.status}`,
      );
    }
    return parsed as T;
  }

  /** Lets one new machine enroll without the owner token. */
  inviteMachine() {
    return this.call<{ readonly code: string }>("POST", "/v1/machine-invites");
  }

  enroll(name: string, publicKey: string, proof?: string) {
    return this.call<{ readonly machine: RelayMachine; readonly token: string }>(
      "POST",
      "/v1/machines",
      { name, publicKey, ...(proof === undefined ? {} : { proof }) },
    );
  }

  join(input: {
    readonly invite: string;
    readonly name: string;
    readonly publicKey: string;
    readonly signKey: string;
    /** From `joinProof`. A relay that already knows this device asks for it. */
    readonly proof: string;
  }) {
    return this.call<{ readonly device: RelayDevice; readonly token: string }>(
      "POST",
      "/v1/devices",
      input,
    );
  }

  invite() {
    return this.call<{ readonly code: string; readonly expiresAt: number }>("POST", "/v1/invites");
  }

  async machines(): Promise<ReadonlyArray<RelayMachine>> {
    return (await this.call<{ machines: ReadonlyArray<RelayMachine> }>("GET", "/v1/machines"))
      .machines;
  }

  async devices(): Promise<ReadonlyArray<RelayDevice>> {
    return (await this.call<{ devices: ReadonlyArray<RelayDevice> }>("GET", "/v1/devices")).devices;
  }

  removeMachine(id: string) {
    return this.call<null>("DELETE", `/v1/machines/${encodeURIComponent(id)}`);
  }

  removeDevice(id: string) {
    return this.call<null>("DELETE", `/v1/devices/${encodeURIComponent(id)}`);
  }

  async roster(): Promise<ReadonlyArray<RosterEntry>> {
    return (await this.call<{ entries: ReadonlyArray<RosterEntry> }>("GET", "/v1/roster")).entries;
  }

  /** Fails with status 409 if another device added an entry first. */
  appendRoster(at: number, entries: ReadonlyArray<RosterEntry>) {
    return this.call<null>("POST", "/v1/roster", { at, entries });
  }

  /** The key a browser subscribes to for notifications from this relay's machines. */
  async pushKey(): Promise<string> {
    return (await this.call<{ publicKey: string }>("GET", "/v1/push")).publicKey;
  }

  /** Passes an encrypted notification on; "gone" means the browser unsubscribed. */
  async push(endpoint: string, sealed: Uint8Array, ttlSeconds: number): Promise<"sent" | "gone"> {
    const body = { endpoint, body: toBase64(sealed), ttl: ttlSeconds };
    return (await this.call<{ result: "sent" | "gone" }>("POST", "/v1/push", body)).result;
  }

  socketUrl(path: string): string {
    return `${this.url.replace(/^http/, "ws")}${path}`;
  }

  /** Browsers can't set headers on a WebSocket, so the token is offered as a subprotocol. */
  socketProtocols(): Array<string> {
    return [RELAY_PROTOCOL, `${TOKEN_PROTOCOL}${this.token}`];
  }
}
