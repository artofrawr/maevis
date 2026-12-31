import {
  NAVIGATION_ENTRY_LABELS,
  OPTIONAL_NAVIGATION_ENTRIES,
} from "@maevis/client-runtime/navigation-entries";
import { searchableSetting } from "./settingsSearch";
import { ChartNoAxesColumnIcon, ChevronDownIcon } from "lucide-react";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { IssueGlyph } from "../issue/issuePresentation";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { Menu, MenuCheckboxItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SettingResetButton, SettingsRow } from "./settingsLayout";

const NAVIGATION_ENTRY_ICONS = {
  pullRequests: PullRequestGlyph.pullRequest,
  issues: IssueGlyph.issue,
  usage: ChartNoAxesColumnIcon,
} as const;

export function SidebarNavigationSettings() {
  const [hidden, setHidden] = useHiddenNavigationEntries();
  const visible = OPTIONAL_NAVIGATION_ENTRIES.filter((entry) => !hidden.includes(entry));
  const summary =
    visible.length > 0
      ? new Intl.ListFormat("en", { type: "conjunction", style: "narrow" }).format(
          visible.map((entry) => NAVIGATION_ENTRY_LABELS[entry]),
        )
      : "None";
  return (
    <SettingsRow
      {...searchableSetting("navigation-entries")}
      devicePreference
      description="Choose which links appear in the sidebar. Settings always stays visible. Saved on this device."
      resetAction={
        hidden.length > 0 ? (
          <SettingResetButton
            ariaLabel="Show all navigation entries"
            onClick={() => setHidden([])}
          />
        ) : null
      }
      control={
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-between sm:w-auto sm:max-w-80"
                aria-label={`Navigation entries: ${summary}`}
              />
            }
          >
            <span className="truncate">{summary}</span>
            <ChevronDownIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            {OPTIONAL_NAVIGATION_ENTRIES.map((entry) => {
              const Icon = NAVIGATION_ENTRY_ICONS[entry];
              const label = NAVIGATION_ENTRY_LABELS[entry];
              return (
                <MenuCheckboxItem
                  key={entry}
                  indicatorPlacement="end"
                  checked={!hidden.includes(entry)}
                  onCheckedChange={(checked) =>
                    setHidden((current) =>
                      checked ? current.filter((value) => value !== entry) : [...current, entry],
                    )
                  }
                >
                  <span className="flex items-center gap-2">
                    <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                    <span>{label}</span>
                  </span>
                </MenuCheckboxItem>
              );
            })}
          </MenuPopup>
        </Menu>
      }
    />
  );
}
