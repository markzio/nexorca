# NexHub plugin for Orca

An [Orca](https://github.com/stablyai/orca) plugin that brings the NexHub workbench to Orca's sidebar: distribute skills, agents, rules and MCP servers to local coding clients, register projects, sync agent sessions and project artifacts to a NexHub server, and manage the model service and SSH MCP.

It runs as a `trusted-worker` plugin: the worker is a separate Node.js process on your computer, and the panel is written with Orca's components.

## Install

Requirements: Orca 1.4.259 or newer with plugins enabled.

- **From a Git URL**: Settings → Plugins → Add plugin → From a Git URL, then paste a release or tag URL of this repository.
- **From a folder** (for development): Settings → Plugins → Development folders, then add this folder.
- **From a catalog**: add a catalog that lists `markzio.nexhub`.

After installing, open the **NexHub** panel, enter the NexHub server address and API key under **Connection**, and register the projects whose sessions and artifacts should sync.

## What works where

| Feature | Official Orca | NexOrca |
|---|---|---|
| Server connection, skills, agents, rules, MCP deployment | yes | yes |
| Registered projects, project artifacts sync, heartbeat | yes | yes |
| Model service, SSH connections, SSH MCP | yes | yes |
| Session transcript upload | no | yes (`agent.exportSession`) |
| Reusing MCP servers configured in Orca | no | yes (`mcp.listServers`, `mcp.exportServers`) |

On official Orca the two rows above are switched off and the panel says why; a sync then uploads artifacts only and reports the skipped sessions as a visible message.

## Data and secrets

- Settings, the skill ledger, registered projects and sync results live in the plugin's own storage.
- The API key, the model service key and SSH passwords live in the plugin's encrypted secrets. Where the operating system has no key store, the panel says so and keys cannot be saved.
- Data left by the built-in NexHub module of an earlier NexOrca release can be imported from the **Diagnostics** tab. The import keeps what the plugin already has and asks you to re-enter secrets the old release encrypted.

## Develop

```bash
npm install
npm run typecheck
npm test
npm run build      # writes dist/main.mjs, the bundled worker
```

Orca's type declarations for plugins are kept under `types/`. To refresh them from a newer Orca, run `orca plugin types .` in an Orca checkout and copy `.orca/types/orca*` into `types/`.

`orca plugin validate .` and `orca plugin check .` from an Orca checkout check the manifest and render the panel against a mock host.

## License

MIT. The plugin bundles `fflate`, `jsonc-parser` and `smol-toml` (all MIT).
