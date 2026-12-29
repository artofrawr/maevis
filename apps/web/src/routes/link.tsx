import { createFileRoute } from "@tanstack/react-router";

import { RelayLinkSurface } from "../components/auth/RelayLinkSurface";

export const Route = createFileRoute("/link")({ component: RelayLinkSurface });
