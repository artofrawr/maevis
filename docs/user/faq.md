# FAQ

## What does maevis add to Claude Code and Codex?

One place for all your threads on all your machines, on your phone too. maevis drives the agents you have installed. It is not an agent itself.

## Can I use my Claude or ChatGPT subscription?

Yes. maevis starts the Claude Code and Codex you signed in to on your machine. An API key works too: add another provider in **Settings → Providers** with its own environment variables.

## Can I add a bunch of accounts for one provider?

You can add a second one, such as work and personal: see [Codex](./providers-codex.md#use-multiple-accounts) and [Claude](./providers-claude.md#multiple-accounts-and-presets). maevis doesn't switch between accounts automatically, because a provider may ban accounts for that.

## Does my code go through your servers?

No. Your machine talks to your provider directly. The relay is one you host yourself, and it only passes on traffic it can't read. See [how maevis protects your machines](../SECURITY.md).

## Does maevis collect usage data?

No.

## Is there a hosted relay or a paid version?

No. maevis is fully open source, and you [host the relay yourself](../relay.md). On one computer you don't need a relay.

## Can I fork it?

Yes. It is Apache-2.0. A fork you distribute needs its own name and icon: see the [trademark policy](../../TRADEMARK.md).

## Must my computer stay on?

Yes. Agents run there. `maevis service install` keeps the server running in the background.

## Why does an agent keep asking for approval?

Threads start **Supervised**. Choose another mode in the composer: see [Permission modes](./permission-modes.md).

## Worktrees fill my disk. How do I clean them up?

Turn on automatic cleanup in **Settings → Worktrees → Cleanup**. See [Storage cleanup](./project-settings.md#storage-cleanup).
