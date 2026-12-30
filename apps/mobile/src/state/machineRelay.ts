import { createMachineRelayAtoms } from "@maevis/client-runtime/state/machine-relay";

import { connectionAtomRuntime } from "../connection/runtime";

export const machineRelay = createMachineRelayAtoms(connectionAtomRuntime);
