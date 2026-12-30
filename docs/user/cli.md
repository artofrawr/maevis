# CLI reference (`maevis`)

The `maevis` command runs and manages maevis servers, background services, remote access, threads, workflows, and diagnostics. Run `maevis --help` or `maevis <command> --help` for full flags.

See [Install maevis](./install.md#command-line) for installation (`curl -fsSL https://maevis.ai/install.sh | sh`).

## Running and connecting

| Command                          | Description                                                                                                                                                                                                        |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `maevis [path]` / `maevis start` | Start a foreground server and open the web app (optionally in a project directory).                                                                                                                                |
| `maevis serve`                   | Start the server without opening a browser (`--port`, `--base-dir`).                                                                                                                                               |
| `maevis app [path]`              | Open a directory as a project/thread in the running desktop app.                                                                                                                                                   |
| `maevis up`                      | Set up this computer: run maevis in the background, join your relay and show a QR code for your first device. Takes a relay address or a [join link](./remote-access.md#add-another-computer) (`--name`, `--yes`). |
| `maevis relay`                   | Manage this computer's place on the relay (`setup`, `link`, `status`, `leave`). `maevis up` and `maevis pair` cover the usual cases. See [Host your own relay](../relay.md).                                       |
| `maevis status`                  | Show the background service, the relay and the devices that can connect (`--json`).                                                                                                                                |
| `maevis pair`                    | Show a link and a QR code that add one device through the relay.                                                                                                                                                   |

## Background service and updates

| Command                   | Description                                                                                                                                         |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `maevis service`          | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `maevis update [version]` | Update `maevis` and the service (`--channel nightly`, `--allow-downgrade`, `--yes`).                                                                |
| `maevis install`          | Install this version as the `maevis` command. To install the background service, run `maevis service install`.                                      |
| `maevis uninstall`        | Remove the launcher, background service, and downloaded versions (keeps `~/.maevis/userdata` and `service.env`).                                    |

## Threads, projects, and workflows

| Command           | Description                                                                                                                                                                                                                                                     |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `maevis thread`   | Script threads on the host (`start`, `send`, `show`, `configure`, `settle`, `unsettle`, `list`; supports `--wait`, `--json`, `--worktree`, `--local`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-maevis-thread). |
| `maevis project`  | Manage projects on the host (e.g. `maevis project add <path> --track <folder>`).                                                                                                                                                                                |
| `maevis workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                                                                          |

## Environments, auth, themes, and policy

| Command              | Description                                                                                                                                                                                   |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `maevis environment` | Name this environment on every device (`maevis environment name "Big Box"`, `--reset`), or link peer environments (`link <computer> --pairing-code <code> --access <mode>`, `--from <file>`). |
| `maevis auth`        | Manage pairing codes and sessions (`pairing create`, `session list/revoke/issue`).                                                                                                            |
| `maevis theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                                                           |
| `maevis policy`      | Validate, inspect, sign, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`, `sign`).                                       |

## Diagnostics and maintenance

| Command                | Description                                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `maevis doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read.           |
| `maevis browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless browser that checks visuals. |
| `maevis trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                                       |
| `maevis triage`        | Launch Claude Code or Codex in your terminal with the maevis triage playbook.                                        |
| `maevis feedback`      | Send or inspect agent feedback reports (`list [--json]`, `--kind`, `--subject`, `--expected`, `--actual`).           |
