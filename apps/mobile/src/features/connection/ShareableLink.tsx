import { qrCodePath } from "@maevis/client-runtime/qr-code-path";
import { useGT } from "gt-react-native";
import { Platform, Share, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { Button } from "../../components/ui/Button";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";

/** Copy and Share for a link or command that lets one new computer or device in. */
export function ShareButtons(props: {
  readonly text: string;
  /** Named in logs, which must never hold the text itself. */
  readonly target: string;
  readonly link?: boolean;
}) {
  const gt = useGT();
  return (
    <View className="flex-row gap-3">
      <View className="flex-1">
        <Button
          label={gt`Copy`}
          icon="doc.on.doc"
          tone="primary"
          fullWidth
          onPress={() => copyTextWithHaptic(props.text, { target: props.target })}
        />
      </View>
      <View className="flex-1">
        <Button
          label={gt({ context: "verb, opens the system share sheet" })`Share`}
          icon="square.and.arrow.up"
          fullWidth
          onPress={() => {
            // Android ignores `url`. The rejection is dropped: it could repeat the link.
            Share.share(
              props.link && Platform.OS === "ios" ? { url: props.text } : { message: props.text },
            ).catch(() => undefined);
          }}
        />
      </View>
    </View>
  );
}

export function QrCode({ url }: { readonly url: string }) {
  const gt = useGT();
  const { path, size } = qrCodePath(url, "M", 2);
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={gt`QR code. Scan it on the other device.`}
      className="self-center overflow-hidden rounded-2xl bg-white p-2"
    >
      <Svg width={232} height={232} viewBox={`0 0 ${size} ${size}`}>
        <Path d={path} fill="#000" />
      </Svg>
    </View>
  );
}
