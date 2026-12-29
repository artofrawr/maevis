# Contributing

Open an issue before a large change, so nobody builds something that won't be merged. Small fixes can go straight to a pull request.

## Sign your commits off

maevis uses the [Developer Certificate of Origin](https://developercertificate.org). Add a sign-off to every commit with `git commit -s`. It says that you wrote the change, or have the right to submit it, under Apache-2.0. There is no contributor agreement.

## Set up

```sh
pnpm install
pnpm exec vp run dev                  # server and web client
pnpm exec vp run check                # format, lint and types
go test ./relay                       # the relay
(cd packages/relay-link && pnpm test) # the encrypted link against a real relay; needs Go
```

[AGENTS.md](AGENTS.md) describes the layout and the conventions, for people as much as for agents.

## One problem

One pull request solves one problem. Say what was wrong and how you checked the fix. Add a test when it would catch the problem coming back.

## Security

Don't open an issue for a vulnerability. See [SECURITY.md](SECURITY.md).
