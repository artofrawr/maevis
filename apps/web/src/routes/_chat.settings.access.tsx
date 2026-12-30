import { createFileRoute } from "@tanstack/react-router";
import { AccessSettings } from "../components/settings/ConnectionsSettings";

function SettingsAccessRoute() {
  return <AccessSettings />;
}

export const Route = createFileRoute("/_chat/settings/access")({
  component: SettingsAccessRoute,
});
