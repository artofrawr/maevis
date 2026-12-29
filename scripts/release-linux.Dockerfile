# Builds the Linux CLI archive on the oldest supported Ubuntu, because the binaries need at
# least its glibc. scripts/release-local.sh runs it with the source mounted at /src.
FROM ubuntu:22.04
RUN apt-get update && apt-get install -y --no-install-recommends \
  build-essential ca-certificates curl git libatomic1 patchelf pkg-config python3 unzip xz-utils zstd \
  && rm -rf /var/lib/apt/lists/*
ARG TARGETARCH
ARG NODE_VERSION
ARG PNPM_VERSION
RUN arch=$([ "$TARGETARCH" = amd64 ] && echo x64 || echo arm64) \
  && curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-$arch.tar.xz" \
  | tar -xJ -C /usr/local --strip-components=1 \
  && npm install -g "pnpm@$PNPM_VERSION"
# Rust crashes under emulation, so the arm64 image also compiles for x64.
RUN [ "$TARGETARCH" != arm64 ] || { apt-get update \
  && apt-get install -y --no-install-recommends gcc-x86-64-linux-gnu libc6-dev-amd64-cross \
  && rm -rf /var/lib/apt/lists/* \
  && curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal --target x86_64-unknown-linux-gnu; }
ENV PATH=/root/.cargo/bin:$PATH CI=true \
  CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_LINKER=x86_64-linux-gnu-gcc
WORKDIR /build
