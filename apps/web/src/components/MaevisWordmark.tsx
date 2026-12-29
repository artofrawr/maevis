import type { SVGProps } from "react";

import { MAEVIS_WORDMARK_PATH } from "./maevisWordmarkPath";

export function MaevisWordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="23.2942 37 78.8677 56.96" xmlns="http://www.w3.org/2000/svg">
      <path d={MAEVIS_WORDMARK_PATH} fill="currentColor" />
    </svg>
  );
}
