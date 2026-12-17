# desktop

An Electron application with React and TypeScript

## Recommended IDE Setup

- [VSCode](https://code.visualstudio.com/) + [ESLint](https://marketplace.visualstudio.com/items?itemName=dbaeumer.vscode-eslint) + [Prettier](https://marketplace.visualstudio.com/items?itemName=esbenp.prettier-vscode)

## Project Setup

### Install

```bash
$ pnpm install
```

### Development

```bash
$ pnpm dev
```

The desktop dev server builds and watches the local Runtime. After a successful rebuild, restart the Sidecar in Settings to load the updated code. Set `TEWIO_RUNTIME_URL` to attach to an external Runtime or `TEWIO_RUNTIME_ENTRY` to launch a custom entry. Either setting skips the development watcher.

### Preview and package

Run these commands from `apps/desktop`. Each one builds the Runtime, type-checks the desktop app, and builds the Electron application before previewing or packaging it.

```bash
# Preview
$ pnpm start

# Unpacked application for the host platform
$ pnpm build:unpack

# For Windows
$ pnpm build:win

# For macOS
$ pnpm build:mac

# For Linux
$ pnpm build:linux
```
