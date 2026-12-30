import { satisfiesSemverRange } from "@maevis/shared/semver";

const nodeEngineCheckMain = function nodeEngineCheckMain() {
  const range = process.argv[2] || "";
  const rawVersion =
    process.versions && process.versions.node ? process.versions.node : process.version;

  if (!satisfiesSemverRange(rawVersion, range)) {
    process.stderr.write(
      "WSL node " + rawVersion + " does not satisfy required range " + range + ".\n",
    );
    process.exit(1);
  }
};

function buildNodeEngineCheckScript(): string {
  return `${satisfiesSemverRange.toString()}
(${nodeEngineCheckMain.toString()})();`;
}

const WSL_NODE_ENV_SCRIPT = `prepend_path_if_dir() {
  if [ -d "$1" ]; then
    case ":$PATH:" in
      *":$1:"*) ;;
      *) PATH="$1:$PATH" ;;
    esac
  fi
}

node_satisfies_engine() {
  MAEVIS_NODE_ENGINE_RANGE=@@MAEVIS_NODE_ENGINE_RANGE@@
  if [ -z "$MAEVIS_NODE_ENGINE_RANGE" ]; then
    return 0
  fi
  node - "$MAEVIS_NODE_ENGINE_RANGE" <<'NODE'
@@MAEVIS_NODE_ENGINE_CHECK_SCRIPT@@
NODE
}

ensure_node_path() {
  if command -v node >/dev/null 2>&1 && node_satisfies_engine >/dev/null 2>&1; then
    return 0
  fi

  prepend_path_if_dir "$HOME/.local/bin"
  prepend_path_if_dir "$HOME/bin"
  prepend_path_if_dir "/opt/homebrew/bin"
  prepend_path_if_dir "/home/linuxbrew/.linuxbrew/bin"
  prepend_path_if_dir "/usr/local/bin"
  prepend_path_if_dir "/usr/bin"
  prepend_path_if_dir "/bin"

  if [ -z "\${VOLTA_HOME:-}" ]; then
    VOLTA_HOME="$HOME/.volta"
  fi
  export VOLTA_HOME
  prepend_path_if_dir "$VOLTA_HOME/bin"

  prepend_path_if_dir "$HOME/.asdf/shims"
  prepend_path_if_dir "$HOME/.asdf/bin"
  if [ ! -x "$HOME/.asdf/shims/node" ] && [ -s "$HOME/.asdf/asdf.sh" ]; then
    # shellcheck disable=SC1090
    . "$HOME/.asdf/asdf.sh"
  fi

  prepend_path_if_dir "$HOME/.local/share/mise/shims"
  prepend_path_if_dir "$HOME/.mise/shims"
  if ! command -v node >/dev/null 2>&1 && command -v mise >/dev/null 2>&1; then
    eval "$(mise activate sh)" >/dev/null 2>&1 || true
  fi

  if [ -z "\${FNM_DIR:-}" ]; then
    FNM_DIR="$HOME/.local/share/fnm"
  fi
  export FNM_DIR
  prepend_path_if_dir "$FNM_DIR"
  prepend_path_if_dir "$HOME/.fnm"
  if ! command -v node >/dev/null 2>&1 && command -v fnm >/dev/null 2>&1; then
    eval "$(fnm env --shell bash)" >/dev/null 2>&1 || true
    fnm use --silent-if-unchanged >/dev/null 2>&1 || fnm use default >/dev/null 2>&1 || true
  fi

  prepend_path_if_dir "$HOME/.nodenv/bin"
  prepend_path_if_dir "$HOME/.nodenv/shims"
  if ! command -v node >/dev/null 2>&1 && command -v nodenv >/dev/null 2>&1; then
    eval "$(nodenv init -)" >/dev/null 2>&1 || true
  fi

  if [ -z "\${NVM_DIR:-}" ]; then
    NVM_DIR="$HOME/.nvm"
  fi
  export NVM_DIR

  if [ -s "$NVM_DIR/nvm.sh" ]; then
    # shellcheck disable=SC1090
    . "$NVM_DIR/nvm.sh"
    if ! command -v node >/dev/null 2>&1 && command -v nvm >/dev/null 2>&1; then
      nvm use --silent default >/dev/null 2>&1 || nvm use --silent node >/dev/null 2>&1 || nvm use --silent --lts >/dev/null 2>&1 || true
    fi
  fi

  if ! command -v node >/dev/null 2>&1 && [ -d "$NVM_DIR/versions/node" ]; then
    for MAEVIS_NODE_BIN in "$NVM_DIR"/versions/node/*/bin; do
      if [ -x "$MAEVIS_NODE_BIN/node" ]; then
        PATH="$MAEVIS_NODE_BIN:$PATH"
        export PATH
      fi
    done
  fi

  command -v node >/dev/null 2>&1 && node_satisfies_engine
}
`;

/**
 * Shell functions that put the distro's Node on PATH. wsl.exe starts no login shell, so version
 * managers that only shell startup files set up have to be found by their usual directories.
 */
export function buildWslNodeEnvScript(nodeEngineRange: string | null): string {
  // Replacer functions keep `$` patterns in the values literal.
  return WSL_NODE_ENV_SCRIPT.replaceAll(
    "@@MAEVIS_NODE_ENGINE_RANGE@@",
    () => `'${(nodeEngineRange?.trim() ?? "").replaceAll("'", "'\\''")}'`,
  )
    .replaceAll("@@MAEVIS_NODE_ENGINE_CHECK_SCRIPT@@", buildNodeEngineCheckScript)
    .trimEnd();
}
