import { epubPreviewRequest } from "@maevis/shared/filePreview";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "./index.css";
import { OfficeFilePreview } from "./components/files/OfficeFilePreview";
import { SharedTooltipProvider } from "./components/ui/shared-tooltip";
import { refreshTheme } from "./hooks/useTheme";

const request = epubPreviewRequest(new URL(location.href));
const root = document.getElementById("maevis-epub-preview");
if (root) {
  refreshTheme();
  createRoot(root).render(
    <SharedTooltipProvider>
      {request ? (
        <OfficeFilePreview {...request} kind="epub" />
      ) : (
        <p className="p-4 text-sm">The file is unavailable.</p>
      )}
    </SharedTooltipProvider>,
  );
}
