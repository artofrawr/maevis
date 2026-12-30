import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as NodeDgram from "node:dgram";
import * as NodeOS from "node:os";
import * as NodeSea from "node:sea";

export const Platform = Context.Reference<NodeJS.Platform>("@maevis/shared/HostProcess/Platform", {
  defaultValue: () => process.platform,
});

export const Architecture = Context.Reference<NodeJS.Architecture>(
  "@maevis/shared/HostProcess/Architecture",
  {
    defaultValue: () => process.arch,
  },
);

export const KernelRelease = Context.Reference<string>("@maevis/shared/HostProcess/KernelRelease", {
  defaultValue: () => NodeOS.release(),
});

// Both defaults need the same process report. A failed read can be transient.
let cachedGlibcVersionRuntime: string | undefined;

// Without excludeNetwork, getReport() does a synchronous reverse DNS lookup per open socket.
function readGlibcVersionRuntime(): string | undefined {
  if (cachedGlibcVersionRuntime !== undefined) return cachedGlibcVersionRuntime;
  const report = process.report as (NodeJS.ProcessReport & { excludeNetwork: boolean }) | undefined;
  if (!report) return undefined;
  const excludeNetwork = report.excludeNetwork;
  try {
    report.excludeNetwork = true;
    const header = (report.getReport() as { header?: { glibcVersionRuntime?: unknown } }).header;
    if (typeof header?.glibcVersionRuntime !== "string") return undefined;
    cachedGlibcVersionRuntime = header.glibcVersionRuntime;
    return cachedGlibcVersionRuntime;
  } catch {
    return undefined;
  } finally {
    report.excludeNetwork = excludeNetwork;
  }
}

export const LinuxLibc = Context.Reference<"gnu" | "musl">("@maevis/shared/HostProcess/LinuxLibc", {
  defaultValue: () => (readGlibcVersionRuntime() === undefined ? "musl" : "gnu"),
});

/** The running glibc, such as `2.39`; undefined off glibc. */
export const GlibcVersion = Context.Reference<string | undefined>(
  "@maevis/shared/HostProcess/GlibcVersion",
  {
    defaultValue: readGlibcVersionRuntime,
  },
);

export const Hostname = Context.Reference<string>("@maevis/shared/HostProcess/Hostname", {
  defaultValue: () => NodeOS.hostname(),
});

export const HomeDirectory = Context.Reference<string>("@maevis/shared/HostProcess/HomeDirectory", {
  defaultValue: () => NodeOS.homedir(),
});

export const Environment = Context.Reference<NodeJS.ProcessEnv>(
  "@maevis/shared/HostProcess/Environment",
  {
    defaultValue: () => process.env,
  },
);

export const WorkingDirectory = Context.Reference<string>(
  "@maevis/shared/HostProcess/WorkingDirectory",
  {
    defaultValue: () => process.cwd(),
  },
);

export const ExecutablePath = Context.Reference<string>(
  "@maevis/shared/HostProcess/ExecutablePath",
  {
    defaultValue: () => process.execPath,
  },
);

export const Arguments = Context.Reference<ReadonlyArray<string>>(
  "@maevis/shared/HostProcess/Arguments",
  {
    defaultValue: () => process.argv,
  },
);

/** Original shell command spelling; argv[0] and execPath instead identify the resolved binary. */
export const InvokedAs = Context.Reference<string>("@maevis/shared/HostProcess/InvokedAs", {
  defaultValue: () => process.argv0,
});

export const IsExecutable = Context.Reference<boolean>("@maevis/shared/HostProcess/IsExecutable", {
  defaultValue: () => NodeSea.isSea(),
});

export class HostnameLookupError extends Schema.TaggedError<HostnameLookupError>()(
  "HostnameLookupError",
  { hostname: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not resolve ${this.hostname}.`;
  }
}

export const NetworkInterfaces = Context.Reference<
  () => ReturnType<typeof NodeOS.networkInterfaces>
>("@maevis/shared/HostProcess/NetworkInterfaces", {
  defaultValue: () => NodeOS.networkInterfaces,
});

// A UDP connect only asks the OS for its route and sends nothing. The target is a documentation
// address, because a DNS server such as 1.1.1.1 can have its own route past a VPN.
const readInternetAddress = Effect.promise(async () => {
  const socket = NodeDgram.createSocket("udp4");
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("error", reject);
      // Without a route this callback gets the error and no "error" event follows.
      socket.connect(443, "192.0.2.1", (error?: Error) => (error ? reject(error) : resolve()));
    });
    return socket.address().address;
  } finally {
    socket.close();
  }
}).pipe(Effect.catchCause(() => Effect.undefined));

/** The local IPv4 address new internet connections use; undefined offline and on Windows. */
export const InternetAddress = Context.Reference<Effect.Effect<string | undefined>>(
  "@maevis/shared/HostProcess/InternetAddress",
  {
    // Not tried on Windows yet: the UDP bind may make its firewall ask the user.
    defaultValue: () =>
      Effect.flatMap(isWindows, (windows) => (windows ? Effect.undefined : readInternetAddress)),
  },
);

export const AvailableMemoryBytes = Context.Reference<() => number>(
  "@maevis/shared/HostProcess/AvailableMemoryBytes",
  { defaultValue: () => process.availableMemory },
);

export const TotalMemoryBytes = Context.Reference<() => number>(
  "@maevis/shared/HostProcess/TotalMemoryBytes",
  {
    defaultValue: () => NodeOS.totalmem,
  },
);

export const UserId = Context.Reference<number | undefined>("@maevis/shared/HostProcess/UserId", {
  defaultValue: () => process.getuid?.(),
});

export const isWindows = Effect.map(Platform, (platform) => platform === "win32");
