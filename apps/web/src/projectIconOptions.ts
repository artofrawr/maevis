import { searchIconNames } from "@maevis/client-runtime/icon-search";
import { ProjectMonogramText } from "@maevis/contracts/project";
import { countProjectMonogramGraphemes } from "@maevis/shared/projectMonogram";
import * as Schema from "effect/Schema";
import { lucideIconNames } from "./lib/lucideIconByName";
export { PROJECT_ICON_COLORS, projectIconColorClassName } from "./projectIconColors";

const isProjectMonogramText = Schema.is(ProjectMonogramText);

export const PROJECT_ICON_CATEGORIES: ReadonlyArray<{
  readonly label: string;
  readonly icons: ReadonlyArray<string>;
}> = [
  {
    label: "Work",
    icons: [
      "briefcase",
      "kanban",
      "list-todo",
      "clipboard-list",
      "calendar",
      "target",
      "flag",
      "trophy",
      "presentation",
      "chart-line",
      "chart-pie",
      "users",
      "message-square",
      "mail",
      "inbox",
      "megaphone",
      "handshake",
    ],
  },
  {
    label: "Code",
    icons: [
      "folder-code",
      "code-2",
      "terminal",
      "braces",
      "bug",
      "git-branch",
      "git-pull-request",
      "git-merge",
      "git-commit-horizontal",
      "server",
      "database",
      "cpu",
      "bot",
      "sparkles",
      "workflow",
      "blocks",
      "puzzle",
      "cloud-cog",
    ],
  },
  {
    label: "Files",
    icons: [
      "folder",
      "folder-open",
      "folder-git-2",
      "file",
      "file-text",
      "file-code",
      "files",
      "archive",
      "book-open",
      "notebook-pen",
      "bookmark",
      "image",
      "paperclip",
      "package",
    ],
  },
  {
    label: "Status",
    icons: [
      "circle-check",
      "circle-alert",
      "circle-dot",
      "clock",
      "hourglass",
      "timer",
      "eye",
      "shield-check",
      "lock",
      "flame",
      "zap",
      "star",
      "heart",
      "pin",
      "bell",
    ],
  },
  {
    label: "Objects",
    icons: [
      "rocket",
      "wrench",
      "cog",
      "lightbulb",
      "flask-conical",
      "key",
      "palette",
      "pen-tool",
      "camera",
      "music",
      "gamepad-2",
      "gift",
      "coffee",
      "shopping-bag",
      "brain",
    ],
  },
  {
    label: "Places",
    icons: [
      "globe-2",
      "cloud",
      "smartphone",
      "monitor",
      "layers-3",
      "house",
      "map",
      "compass",
      "plane",
      "leaf",
      "sun",
      "moon",
    ],
  },
];

const CATEGORY_ICONS = PROJECT_ICON_CATEGORIES.flatMap((category) => category.icons);

export const PROJECT_EMOJI_CATEGORIES: ReadonlyArray<{
  readonly label: string;
  readonly emojis: ReadonlyArray<{ readonly emoji: string; readonly label: string }>;
}> = [
  {
    label: "Work and tech",
    emojis: [
      { emoji: "💻", label: "Computer" },
      { emoji: "🖥️", label: "Desktop" },
      { emoji: "⌨️", label: "Keyboard" },
      { emoji: "📱", label: "Mobile" },
      { emoji: "🌐", label: "Web" },
      { emoji: "🤖", label: "Robot" },
      { emoji: "🧠", label: "Brain" },
      { emoji: "⚙️", label: "Gear" },
      { emoji: "🛠️", label: "Tools" },
      { emoji: "🧪", label: "Test tube" },
      { emoji: "🗄️", label: "Database" },
      { emoji: "☁️", label: "Cloud" },
      { emoji: "📦", label: "Package" },
      { emoji: "🔒", label: "Lock" },
    ],
  },
  {
    label: "Ideas and status",
    emojis: [
      { emoji: "🚀", label: "Rocket" },
      { emoji: "✨", label: "Sparkles" },
      { emoji: "⚡", label: "Lightning" },
      { emoji: "🔥", label: "Fire" },
      { emoji: "💡", label: "Idea" },
      { emoji: "🧩", label: "Puzzle" },
      { emoji: "📊", label: "Chart" },
      { emoji: "📚", label: "Books" },
    ],
  },
  {
    label: "Fun and life",
    emojis: [
      { emoji: "🎮", label: "Game" },
      { emoji: "🎵", label: "Music" },
      { emoji: "🎬", label: "Movie" },
      { emoji: "🖼️", label: "Picture" },
      { emoji: "🛍️", label: "Shopping" },
      { emoji: "🦄", label: "Unicorn" },
      { emoji: "🐙", label: "Octopus" },
      { emoji: "🌱", label: "Seedling" },
    ],
  },
];

export const PROJECT_EMOJIS = PROJECT_EMOJI_CATEGORIES.flatMap((category) => category.emojis);

export function filterProjectIconNames(query: string): ReadonlyArray<string> {
  return searchIconNames(lucideIconNames, query) ?? CATEGORY_ICONS;
}

// The server also rejects monograms longer than two graphemes (ProjectCommands.ts).
export function isValidProjectMonogram(text: string): boolean {
  if (!isProjectMonogramText(text)) return false;
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return countProjectMonogramGraphemes(text, segmenter) <= 2;
}

export function firstEmoji(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(trimmed);
  const segment = segments[Symbol.iterator]().next().value?.segment;
  const isFlag = /^\p{Regional_Indicator}{2}$/u.test(segment ?? "");
  const isKeycap = /^[#*0-9]\uFE0F?\u20E3$/u.test(segment ?? "");
  if (!segment || (!/\p{Extended_Pictographic}/u.test(segment) && !isFlag && !isKeycap)) {
    return null;
  }
  return segment;
}
