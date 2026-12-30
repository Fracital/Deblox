#!/bin/sh
# Fracital/Deblox native installer (POSIX sh).
# Installs deblox-rcc, deblox-native (if built), and the deblox wrapper.
set -eu

REPO_URL="https://github.com/Fracital/Deblox.git"
REPO_BRANCH="main"
DEFAULT_PREFIX="${HOME:-/tmp}/.local"
DEFAULT_SRC="${HOME:-/tmp}/.local/share/deblox/src"

PREFIX="$DEFAULT_PREFIX"
SRC_DIR="$DEFAULT_SRC"
DRY_RUN=0
NO_BUILD=0
JOBS=3

usage() {
  cat <<EOF
Usage: install.sh [options]

Options:
  --dry-run        Print actions without cloning, building, or installing
  --prefix <dir>   Install prefix (default: $DEFAULT_PREFIX)
  --src <dir>      Source checkout directory (default: $DEFAULT_SRC)
  --no-build       Skip building and self-tests (install existing artifacts)
  --help, -h       Show this help message and exit

Example:
  curl -fsSL https://deblox.pages.dev/install.sh | sh
  sh install.sh --dry-run --prefix /opt/deblox
EOF
}

say() {
  printf '%s\n' "$*"
}

warn() {
  printf 'warning: %s\n' "$*" >&2
}

die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

run_cmd() {
  if [ "$DRY_RUN" -eq 1 ]; then
    printf '[dry-run]'
    for arg in "$@"; do
      printf ' %s' "$arg"
    done
    printf '\n'
    return 0
  fi
  "$@"
}

# Parse arguments.
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --no-build)
      NO_BUILD=1
      shift
      ;;
    --prefix)
      [ $# -ge 2 ] || die "--prefix requires a directory argument"
      PREFIX="$2"
      shift 2
      ;;
    --prefix=*)
      PREFIX="${1#--prefix=}"
      [ -n "$PREFIX" ] || die "--prefix requires a non-empty directory"
      shift
      ;;
    --src)
      [ $# -ge 2 ] || die "--src requires a directory argument"
      SRC_DIR="$2"
      shift 2
      ;;
    --src=*)
      SRC_DIR="${1#--src=}"
      [ -n "$SRC_DIR" ] || die "--src requires a non-empty directory"
      shift
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      die "unknown option: $1 (try --help)"
      ;;
  esac
done

BIN_DIR="$PREFIX/bin"
BUILD_DIR="$SRC_DIR/build/release"
RCC_SRC="$BUILD_DIR/deblox-rcc"
NATIVE_SRC="$BUILD_DIR/deblox-native"

# Detect OS and architecture.
UNAME_S="$(uname -s 2>/dev/null || printf 'unknown')"
case "$UNAME_S" in
  Linux*)
    OS="linux"
    ;;
  Darwin*)
    OS="darwin"
    ;;
  *)
    die "unsupported operating system: $UNAME_S (supported: linux, darwin)"
    ;;
esac

UNAME_M="$(uname -m 2>/dev/null || printf 'unknown')"
case "$UNAME_M" in
  x86_64|amd64)
    ARCH="x86_64"
    ;;
  arm64|aarch64)
    ARCH="arm64"
    ;;
  *)
    die "unsupported architecture: $UNAME_M (supported: x86_64, arm64)"
    ;;
esac

say "Deblox native installer"
say "  platform : $OS ($ARCH)"
say "  prefix   : $PREFIX"
say "  src      : $SRC_DIR"
say "  repo     : $REPO_URL ($REPO_BRANCH)"
if [ "$DRY_RUN" -eq 1 ]; then
  say "  mode     : dry-run"
fi
if [ "$NO_BUILD" -eq 1 ]; then
  say "  build    : skipped (--no-build)"
fi

print_install_hints() {
  say "" >&2
  say "Install the missing tools and re-run this script:" >&2
  if [ "$OS" = "linux" ]; then
    say "  Debian/Ubuntu : sudo apt-get install -y git cmake ninja-build build-essential" >&2
    say "  Fedora/RHEL   : sudo dnf install -y git cmake ninja-build gcc gcc-c++ make" >&2
    say "  Arch Linux    : sudo pacman -S --needed git cmake ninja gcc make" >&2
  else
    say "  macOS         : xcode-select --install && brew install git cmake ninja" >&2
  fi
}

# Check required tools.
MISSING=""
if ! command -v git >/dev/null 2>&1; then
  MISSING="$MISSING git"
fi

GENERATOR="Ninja"
if [ "$NO_BUILD" -eq 0 ]; then
  if ! command -v cmake >/dev/null 2>&1; then
    MISSING="$MISSING cmake"
  fi
  if command -v ninja >/dev/null 2>&1; then
    GENERATOR="Ninja"
  elif command -v make >/dev/null 2>&1; then
    GENERATOR="Unix Makefiles"
  else
    MISSING="$MISSING ninja-or-make"
  fi
  if ! command -v cc >/dev/null 2>&1 && ! command -v gcc >/dev/null 2>&1 && ! command -v clang >/dev/null 2>&1; then
    MISSING="$MISSING cc"
  fi
  if ! command -v c++ >/dev/null 2>&1 && ! command -v g++ >/dev/null 2>&1 && ! command -v clang++ >/dev/null 2>&1; then
    MISSING="$MISSING c++"
  fi
fi

if [ -n "$MISSING" ]; then
  if [ "$DRY_RUN" -eq 1 ]; then
    warn "missing tools (would be required):$MISSING"
  else
    printf 'error: missing required tools:%s\n' "$MISSING" >&2
    print_install_hints
    exit 1
  fi
fi

# Clone or update repository.
if [ -d "$SRC_DIR/.git" ]; then
  say "Updating source checkout in $SRC_DIR..."
  run_cmd git -C "$SRC_DIR" fetch origin "$REPO_BRANCH"
  run_cmd git -C "$SRC_DIR" checkout "$REPO_BRANCH"
  run_cmd git -C "$SRC_DIR" pull --ff-only origin "$REPO_BRANCH"
else
  say "Cloning $REPO_URL ($REPO_BRANCH) into $SRC_DIR..."
  SRC_PARENT="$(dirname "$SRC_DIR")"
  run_cmd mkdir -p "$SRC_PARENT"
  run_cmd git clone --branch "$REPO_BRANCH" --single-branch "$REPO_URL" "$SRC_DIR"
fi

# Build engine.
if [ "$NO_BUILD" -eq 0 ]; then
  say "Building deblox-rcc and deblox-native (generator: $GENERATOR, jobs: $JOBS)..."
  if [ "$DRY_RUN" -eq 1 ]; then
    say "[dry-run] (cd $SRC_DIR && make build-engine JOBS=$JOBS GENERATOR=\"$GENERATOR\")"
  else
    (
      cd "$SRC_DIR"
      make build-engine "JOBS=$JOBS" "GENERATOR=$GENERATOR"
    )
  fi

  say "Running self-tests..."
  if [ "$DRY_RUN" -eq 1 ]; then
    say "[dry-run] $RCC_SRC --self-test"
    say "[dry-run] if [ -x $NATIVE_SRC ]; then $NATIVE_SRC --self-test; fi"
  else
    [ -x "$RCC_SRC" ] || die "expected binary not found after build: $RCC_SRC"
    "$RCC_SRC" --self-test
    if [ -x "$NATIVE_SRC" ]; then
      "$NATIVE_SRC" --self-test
    fi
  fi
fi

# Install binaries and wrapper.
say "Installing binaries to $BIN_DIR..."
run_cmd mkdir -p "$BIN_DIR"

INSTALLED_NATIVE=0
if [ "$DRY_RUN" -eq 1 ]; then
  say "[dry-run] install -m 0755 $RCC_SRC $BIN_DIR/deblox-rcc"
  say "[dry-run] if [ -x $NATIVE_SRC ]; then install -m 0755 $NATIVE_SRC $BIN_DIR/deblox-native; fi"
  say "[dry-run] write wrapper $BIN_DIR/deblox (chmod 0755)"
else
  if [ -x "$RCC_SRC" ]; then
    cp "$RCC_SRC" "$BIN_DIR/deblox-rcc"
    chmod 0755 "$BIN_DIR/deblox-rcc"
  else
    die "deblox-rcc not found at $RCC_SRC (remove --no-build to build it)"
  fi

  if [ -x "$NATIVE_SRC" ]; then
    cp "$NATIVE_SRC" "$BIN_DIR/deblox-native"
    chmod 0755 "$BIN_DIR/deblox-native"
    INSTALLED_NATIVE=1
  else
    warn "deblox-native was not built at $NATIVE_SRC; skipping"
  fi

  # Write the deblox wrapper script.
  WRAPPER="$BIN_DIR/deblox"
  cat >"$WRAPPER" <<EOF
#!/bin/sh
set -eu

DEBLOX_BIN_DIR="$BIN_DIR"
DEBLOX_SRC_DIR="$SRC_DIR"

usage() {
  cat <<'USAGE'
Usage: deblox <command> [args...]

Commands:
  rcc [args...]      Run deblox-rcc
  native [args...]   Run deblox-native (if installed)
  web                Print web portal URL or launch local preview with bun
  self-test          Run --self-test on installed native binaries
  --help, -h         Show this help message
USAGE
}

cmd="\${1:-help}"
if [ \$# -gt 0 ]; then
  shift
fi

case "\$cmd" in
  rcc)
    exec "\$DEBLOX_BIN_DIR/deblox-rcc" "\$@"
    ;;
  native)
    if [ -x "\$DEBLOX_BIN_DIR/deblox-native" ]; then
      exec "\$DEBLOX_BIN_DIR/deblox-native" "\$@"
    fi
    printf 'error: deblox-native is not installed in %s\n' "\$DEBLOX_BIN_DIR" >&2
    exit 1
    ;;
  web)
    if command -v bun >/dev/null 2>&1 && [ -d "\$DEBLOX_SRC_DIR/web" ]; then
      cd "\$DEBLOX_SRC_DIR/web"
      exec bun run preview
    fi
    printf 'Web portal: https://deblox.pages.dev\n'
    ;;
  self-test)
    "\$DEBLOX_BIN_DIR/deblox-rcc" --self-test
    if [ -x "\$DEBLOX_BIN_DIR/deblox-native" ]; then
      "\$DEBLOX_BIN_DIR/deblox-native" --self-test
    fi
    ;;
  --help|-h|help)
    usage
    ;;
  *)
    printf 'error: unknown command: %s\n' "\$cmd" >&2
    usage >&2
    exit 1
    ;;
esac
EOF
  chmod 0755 "$WRAPPER"
fi

# Summary.
say ""
if [ "$DRY_RUN" -eq 1 ]; then
  say "Dry run complete. No files were changed."
else
  say "Deblox installed successfully."
  say "  wrapper : $BIN_DIR/deblox"
  say "  rcc     : $BIN_DIR/deblox-rcc"
  if [ "$INSTALLED_NATIVE" -eq 1 ]; then
    say "  native  : $BIN_DIR/deblox-native"
  else
    say "  native  : not present (skipped)"
  fi
  say "  source  : $SRC_DIR"
fi

case ":${PATH:-}:" in
  *":$BIN_DIR:"*) ;;
  *)
    say ""
    say "Add $BIN_DIR to your PATH if needed:"
    say "  export PATH=\"$BIN_DIR:\$PATH\""
    ;;
esac

say ""
say "Quick commands:"
say "  deblox self-test"
say "  deblox rcc --self-test"
if [ "$DRY_RUN" -eq 1 ] || [ "$INSTALLED_NATIVE" -eq 1 ]; then
  say "  deblox native --self-test"
fi
say "  deblox web"
