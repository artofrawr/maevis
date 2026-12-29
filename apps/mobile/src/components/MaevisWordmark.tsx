import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);

export function MaevisWordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const aspectRatio = 78.8677 / 56.96;
  return (
    <Svg
      accessibilityLabel="maevis"
      height={props.height}
      width={props.height * aspectRatio}
      viewBox="23.2942 37 78.8677 56.96"
    >
      <ThemedPath
        d="M23.2942 93.96L23.2942 37L43.0111 37L62.728 65.48L82.4449 37L102.1618 37L102.1618 93.96L84.6357 93.96L84.6357 63.2892L62.728 93.96L40.8203 63.2892L40.8203 93.96Z"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}
