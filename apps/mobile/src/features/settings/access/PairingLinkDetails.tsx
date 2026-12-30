import { useAtomValue } from "@effect/atom-react";
import {
  accessFailureMessage,
  type AccessEnvironment,
  grantedPermissionsLabel,
  openLinkLeft,
} from "@maevis/client-runtime/access-matrix";
import { toServerClock } from "@maevis/client-runtime/clock";
import { createdPairingLinksAtom } from "@maevis/client-runtime/created-pairing-links";
import type { AccessPairingLink } from "@maevis/client-runtime/environment-access";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@maevis/client-runtime/state/runtime";
import { AuthAccessWriteScope } from "@maevis/contracts/auth";
import type { EnvironmentId } from "@maevis/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { EnvironmentMachineSymbol } from "../../../components/EnvironmentMachineSymbol";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { appAtomRegistry } from "../../../state/atom-registry";
import { authEnvironment } from "../../../state/auth";
import { readEnvironmentScope } from "../../../state/session";
import { useVisibleSecondClock } from "../../threads/use-visible-second-clock";
import { MatrixListRow } from "../components/EnvironmentMatrix";
import { SettingsSection } from "../components/SettingsSection";
import { SettingsSelectRow } from "../components/SettingsSelectRow";
import { useForgetEndedPairingLinks } from "./accessClients";
import { PermissionTable } from "./PermissionTable";
import { useEnvironmentAccess } from "./useEnvironmentAccess";

/**
 * A pairing code nobody has used yet: for an agent on the computer itself, or to link another of the
 * user's computers. Only the device that made it can show it; the server never sends it again.
 */
export function PairingLinkDetails(props: {
  readonly environment: AccessEnvironment;
  readonly link: Pick<AccessPairingLink, "id" | "label" | "scopes" | "expiresAt">;
  readonly onRevoked: () => void;
  readonly onCreateLink: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environment, link } = props;
  const { environmentId } = environment;
  const nowMs = useVisibleSecondClock(true);
  useForgetEndedPairingLinks(nowMs);
  const credential =
    useAtomValue(createdPairingLinksAtom).find(
      (created) => created.environmentId === environmentId && created.id === link.id,
    )?.credential ?? null;
  const { connected, canRead, error } = useEnvironmentAccess(environmentId);
  const [showsPermissions, setShowsPermissions] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const left = openLinkLeft(Date.parse(link.expiresAt) - toServerClock(environmentId, nowMs));

  const revoke = async () => {
    if (!readEnvironmentScope(environmentId, AuthAccessWriteScope)) return;
    setRevoking(true);
    const result = await runAtomCommand(
      appAtomRegistry,
      authEnvironment.revokePairingLink,
      { environmentId, input: { id: link.id } },
      { reportFailure: false },
    );
    setRevoking(false);
    if (result._tag === "Success") return props.onRevoked();
    if (isAtomCommandInterrupted(result)) return;
    Dialog.alert(
      gt`Could not revoke the pairing code`,
      accessFailureMessage(squashAtomCommandFailure(result), environment.label, m) ??
        gt`The action could not be completed. Try again.`,
    );
  };

  return (
    <>
      {credential === null ? null : (
        <Text
          selectable
          numberOfLines={1}
          adjustsFontSizeToFit
          className="py-4 text-center font-mono text-2xl tracking-widest text-foreground"
        >
          {credential}
        </Text>
      )}
      <SettingsSection
        separated
        footer={[
          credential === null
            ? gt`The code is only shown on the device that made it.`
            : gt`Works once. Paste it into an agent on this computer, or where another computer asks for it.`,
          ...(connected && canRead && error === null
            ? []
            : [gt`It may have been used already. This connection can't tell.`]),
        ].join(" ")}
      >
        <SettingsSelectRow
          label={gt`Environment`}
          value={environment.label}
          valueIcon={
            <EnvironmentMachineSymbol
              kind={environment.machine}
              size={18}
              tintColorClassName="accent-icon-muted"
            />
          }
          actions={[]}
          onSelect={() => {}}
        />
        <SettingsSelectRow
          label={gt`Label`}
          value={link.label ?? gt`None`}
          actions={[]}
          onSelect={() => {}}
        />
        <MatrixListRow
          title={gt`Permissions`}
          value={m(grantedPermissionsLabel(link.scopes))}
          accessibilityLabel={[gt`Permissions`, m(grantedPermissionsLabel(link.scopes))].join(", ")}
          trailing={
            <View className="min-h-11 justify-center pr-3">
              <SymbolView
                name={showsPermissions ? "chevron.up" : "chevron.down"}
                size={14}
                tintColorClassName="accent-chevron"
                type="monochrome"
              />
            </View>
          }
          onPress={() => setShowsPermissions(!showsPermissions)}
        />
        <SettingsSelectRow label={gt`Expires`} value={m(left)} actions={[]} onSelect={() => {}} />
      </SettingsSection>
      {showsPermissions ? (
        <PermissionTable environments={[{ ...environment, online: true, scopes: link.scopes }]} />
      ) : null}
      <SettingsSection separated>
        {credential === null ? null : (
          <ListActionRow
            icon="doc.on.doc"
            label={gt`Copy code`}
            onPress={() => copyTextWithHaptic(credential, { target: "pairing code" })}
          />
        )}
        {credential === null && environment.online && environment.canCreateLink ? (
          <ListActionRow
            icon="plus"
            label={gt`New pairing code`}
            onPress={() => props.onCreateLink(environmentId)}
          />
        ) : null}
        {environment.canWrite ? (
          <ListActionRow
            icon="xmark.circle"
            tone="danger"
            label={revoking ? gt`Revoking…` : gt`Revoke code`}
            loading={revoking}
            onPress={() =>
              void Dialog.confirm({
                title: gt`Revoke this pairing code?`,
                message: gt`Nobody can use this code anymore.`,
                confirmText: gt`Revoke`,
                destructive: true,
                onConfirm: () => void revoke(),
              })
            }
          />
        ) : null}
      </SettingsSection>
    </>
  );
}
