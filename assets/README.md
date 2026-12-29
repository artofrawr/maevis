# Brand icons

The mark is maevis v1's: a purple M (`#CBA6F7`) over a green bar (`#A6E3A1`). Production sits on `#1E1E2E`, nightly on `#311E4A` and development on `#122F4D`.

The three Icon Composer projects are the source of truth: `dev/app-icon.icon`, `nightly/app-icon.icon` and `prod/app-icon.icon`. Run `vp run icons:export` from the repository root to regenerate the iOS, Linux, Windows and web assets, and `vp run icons:check` to verify them. This needs Icon Composer 2 or newer on macOS.

These are drawn separately and have to be updated by hand when the mark changes:

- `*/…-macos-1024.png`: an 824×824 body inset 100 pixels on every side, the classic macOS safe area.
- `apps/mobile/assets/android-*.png`.
- `apps/desktop/resources/dmg/*.svg`.
- `apps/web/src/components/maevisWordmarkPath.ts` and `apps/mobile/src/components/MaevisWordmark.tsx`.
