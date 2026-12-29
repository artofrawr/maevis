import { PRODUCT_PROVIDER_DRIVERS } from "@maevis/contracts/productScope";
import * as Context from "effect/Context";
import {
  AcpRegistryDriver,
  type AcpRegistryDriverEnv,
} from "@maevis/provider-acp-registry/server/driver";
import { ClaudeDriver, type ClaudeDriverEnv } from "./Drivers/ClaudeDriver.ts";
import { CodexDriver, type CodexDriverEnv } from "./Drivers/CodexDriver.ts";
import { OpenCodeDriver, type OpenCodeDriverEnv } from "@maevis/provider-opencode/server/driver";
import type {
  AnyProviderDriver,
  ProviderUsageReaderEnv,
} from "@maevis/provider-core/server/driver";

export type BuiltInDriversEnv =
  | AcpRegistryDriverEnv
  | ClaudeDriverEnv
  | CodexDriverEnv
  | OpenCodeDriverEnv;

const offered = <Driver extends { readonly driverKind: string }>(drivers: ReadonlyArray<Driver>) =>
  drivers.filter(({ driverKind }) => PRODUCT_PROVIDER_DRIVERS.includes(driverKind));

const SEEDED_DRIVERS: ReadonlyArray<AnyProviderDriver<BuiltInDriversEnv>> = [
  CodexDriver,
  ClaudeDriver,
  OpenCodeDriver,
  AcpRegistryDriver,
];

export const BUILT_IN_DRIVERS = offered(SEEDED_DRIVERS);

export type BuiltInUsageReadersEnv =
  | ProviderUsageReaderEnv<typeof ClaudeDriver>
  | ProviderUsageReaderEnv<typeof CodexDriver>
  | ProviderUsageReaderEnv<typeof OpenCodeDriver>;

/** Order matters: aggregation keeps the first duplicate record. */
export const BUILT_IN_USAGE_DRIVERS: ReadonlyArray<
  AnyProviderDriver<BuiltInDriversEnv, BuiltInUsageReadersEnv>
> = [ClaudeDriver, CodexDriver, OpenCodeDriver];

/** The providers whose usage may be read; tests of a hidden provider's reader widen it. */
export const UsageDriverKinds = Context.Reference<ReadonlyArray<string>>(
  "maevis/provider/builtInDrivers/UsageDriverKinds",
  { defaultValue: () => PRODUCT_PROVIDER_DRIVERS },
);
