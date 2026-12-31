# Releasing

First describe the release in [CHANGELOG.md](../../CHANGELOG.md), under a heading such as `## 0.2.0 - 2027-01-15`, and commit it. Write for people who use maevis: what they can do now, what changed and what they must do. The headings are Breaking, Added, Changed, Removed and Fixed; leave out the ones you don't need. Without this section the release doesn't start. It also becomes the text of the GitHub release.

Then tag the commit to release and build it on a Mac with Apple silicon:

```sh
git tag v0.2.0 && scripts/release-local.sh 0.2.0
```

This builds the CLI for Macs with Apple silicon and for Linux (x64 and arm64, in Docker), and the signed and notarized Mac app. When all of them pass, it pushes the tag and uploads the files to dl.maevis.ai and a GitHub release. The tag sets the version, so there is no version to change in the source. If something fails, fix it and run the script again: it keeps the files that were finished. The x64 build runs in emulation and sometimes runs out of memory; a second run usually passes. It doesn't run the tests, so check that they pass first.

A tag such as `v0.3.0-preview.20270101.1` builds and checks the same files without publishing them.

### Set up the Mac

Install Docker, the GitHub CLI (`gh auth login`), Rust, Xcode's command line tools and the Node.js version in `package.json`. Then store three secrets in the login keychain. The last two commands ask for the secret:

```sh
open DeveloperIDApplication.p12
xcrun notarytool store-credentials maevis --apple-id <your Apple ID> --team-id <team ID>
security add-generic-password -a maevis -s maevis-dl-token -w
```

`notarytool` wants an app-specific password from account.apple.com. The first time, macOS asks whether `codesign` may use the certificate's key: choose **Always Allow**.

### On GitHub instead

[release.yml](../../.github/workflows/release.yml) does the same on GitHub's machines. Push the tag, then run `gh workflow run release.yml --ref v0.2.0`.

## What dl.maevis.ai serves

| Path              | What                                                                            |
| ----------------- | ------------------------------------------------------------------------------- |
| `/v0.2.0/<file>`  | The release's files and `SHA256SUMS`. They can't be replaced once uploaded.     |
| `/releases.json`  | Every release, newest first. The installer, `maevis update` and phones read it. |
| `/latest-mac.yml` | The Mac app's update feed.                                                      |
| `/latest`         | The current tag. `/latest/Maevis.dmg` redirects to that release's Mac app.      |

The last three are uploaded last, so a failed release is never offered to anyone.

To withdraw a release, upload a `releases.json` without it, plus the previous `latest-mac.yml` and `latest`, with `scripts/dl-upload.sh . <file>`. Computers that already updated stay on it until a newer release.

## The changelog

maevis.ai/changelog shows a copy of `CHANGELOG.md`. After a release, a maintainer copies it to the website's repo.

## The installer

maevis.ai/install.sh is a copy of `scripts/install.sh`, served by the website. Changing the script here does not update it: a maintainer copies it to the website's repo.

## GitHub secrets

For release.yml, set in the GitHub repository: `MACOS_CERT_P12`, `MACOS_CERT_PASSWORD`, `MACOS_SIGN_IDENTITY`, `NOTARY_APPLE_ID`, `NOTARY_TEAM_ID`, `NOTARY_PASSWORD` and `MAEVIS_DL_TOKEN`.
