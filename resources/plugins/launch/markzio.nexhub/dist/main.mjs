// orca-nexhub-plugin worker; bundles fflate, jsonc-parser and smol-toml (MIT). Type definitions come from Orca at runtime.

// src/adapters/orca/extensions.ts
function withExtensions(host) {
  return host;
}

// src/adapters/orca/projects.ts
async function listHostProjects(host) {
  if (!host.has("project.list")) {
    return [];
  }
  const { projects } = await host.call("project.list");
  return projects.filter(
    (project) => (project.hostId === "local" || project.hostId === null) && !isRemoteRuntimePath(project.path)
  ).map((project) => ({
    projectId: project.id,
    title: project.name,
    path: project.path
  }));
}
function isRemoteRuntimePath(path) {
  return /^(?:\\\\wsl(?:\.localhost|\$)|\/\/wsl\.localhost)\\/i.test(path);
}
function toVars(record) {
  return Object.entries(record ?? {}).map(([name, value]) => ({ name, value }));
}
function toConfig(server) {
  if (server.transport === "stdio") {
    if (!server.command) {
      return null;
    }
    return {
      enabled: server.enabled,
      transport: {
        type: "stdio",
        command: server.command,
        args: server.args ?? [],
        env: toVars(server.env)
      }
    };
  }
  if (!server.url) {
    return null;
  }
  return {
    enabled: server.enabled,
    transport: { type: "http", url: server.url, headers: toVars(server.headers) }
  };
}
function createHostMcpReader(host) {
  return async () => {
    if (!host.has("mcp.listServers") || !host.has("mcp.exportServers")) {
      return {};
    }
    const ext = withExtensions(host);
    const listed = await ext.call("mcp.listServers");
    const servers = {};
    for (const chunk of chunks(listed.servers, 20)) {
      const { servers: exported } = await ext.call("mcp.exportServers", {
        serverIds: chunk.map((server) => server.id)
      });
      for (const server of exported) {
        const name = server.name.trim();
        const config = toConfig(server);
        if (name && config) {
          servers[name] = config;
        }
      }
    }
    return servers;
  };
}
function* chunks(items, size) {
  for (let index = 0; index < items.length; index += size) {
    yield items.slice(index, index + size);
  }
}

// src/contracts/session.ts
var UNSUPPORTED_SESSION_SCAN = Object.freeze({
  supported: false,
  reason: "This Orca cannot export session transcripts.",
  sessions: Object.freeze([]),
  readTranscript: async () => null
});

// src/adapters/orca/sessions.ts
var MAX_LISTED_SESSIONS = 200;
var EXPORT_PAGE_BYTES = 256 * 1024;
var MAX_TRANSCRIPT_BYTES = 32 * 1024 * 1024;
async function exportPage(ext, session, maxBytes, cursor) {
  try {
    return await ext.call("agent.exportSession", {
      sessionId: session.sessionId,
      agent: session.agent,
      ...cursor ? { cursor } : {},
      maxBytes
    });
  } catch {
    return null;
  }
}
async function readTranscript(ext, session) {
  const parts = [];
  let size = 0;
  let cursor;
  let version = null;
  for (; ; ) {
    const page = await exportPage(ext, session, EXPORT_PAGE_BYTES, cursor);
    if (!page || page.truncated) {
      return null;
    }
    if (version === null) {
      version = page.sourceVersion;
    } else if (version !== page.sourceVersion) {
      return null;
    }
    parts.push(page.content);
    size += page.content.length;
    if (size > MAX_TRANSCRIPT_BYTES) {
      return null;
    }
    if (!page.nextCursor) {
      break;
    }
    cursor = page.nextCursor;
  }
  const text = parts.join("");
  return text.trim().length > 0 ? text : null;
}
function iso(ms) {
  return ms === null ? null : new Date(ms).toISOString();
}
async function scanHostSessions(host) {
  if (!host.has("agent.listSessions")) {
    return {
      ...UNSUPPORTED_SESSION_SCAN,
      reason: "This Orca cannot list past agent sessions; Orca 1.4.259 or newer is needed."
    };
  }
  if (!host.has("agent.exportSession")) {
    return {
      ...UNSUPPORTED_SESSION_SCAN,
      reason: "This Orca cannot export session transcripts, so sessions are not uploaded."
    };
  }
  const ext = withExtensions(host);
  const { sessions } = await host.call("agent.listSessions", { limit: MAX_LISTED_SESSIONS });
  const metas = [];
  for (const row of sessions) {
    if (row.hostId !== "local" || row.messageCount <= 0) {
      continue;
    }
    const page = await exportPage(ext, row, 0);
    if (!page) {
      continue;
    }
    const updatedAt = iso(row.updatedAt);
    metas.push({
      id: `${row.agent}:${row.sessionId}`,
      agent: row.agent,
      sessionId: row.sessionId,
      title: row.title,
      cwd: page.cwd,
      branch: row.branch,
      model: page.model,
      createdAt: iso(row.createdAt),
      updatedAt,
      modifiedAt: updatedAt ?? (/* @__PURE__ */ new Date()).toISOString(),
      messageCount: row.messageCount,
      totalTokens: row.totalTokens,
      sourceVersion: page.sourceVersion,
      hostId: row.hostId
    });
  }
  return {
    supported: true,
    reason: null,
    sessions: metas,
    readTranscript: (session) => readTranscript(ext, session)
  };
}

// src/core/nexhub-service.ts
import { randomBytes as randomBytes2 } from "node:crypto";
import { homedir as homedir4 } from "node:os";

// src/storage/migration.ts
import { readFile } from "node:fs/promises";
import { join } from "node:path";

// src/storage/secret-vault.ts
var SECRET_NAMES = {
  connectionToken: "connection.token",
  modelApiKey: "model.apiKey",
  sshPassword: (id) => `ssh.password.${id.replace(/[^a-zA-Z0-9_-]/g, "")}`
};
var REF_PREFIX = "secret:v1:";
var PluginSecretVault = class {
  constructor(secrets) {
    this.secrets = secrets;
  }
  secrets;
  async store(name, plainText) {
    await this.secrets.set(name, plainText);
    return `${REF_PREFIX}${name}`;
  }
  async read(reference) {
    if (typeof reference !== "string" || !reference.startsWith(REF_PREFIX)) {
      return null;
    }
    return this.secrets.get(reference.slice(REF_PREFIX.length));
  }
  remove(name) {
    return this.secrets.delete(name);
  }
};
function maskNexHubSecret(secret) {
  const trimmed = secret?.trim();
  if (!trimmed) {
    return null;
  }
  return trimmed.length <= 6 ? "\u2022\u2022\u2022\u2022" : `\u2022\u2022\u2022\u2022${trimmed.slice(-4)}`;
}

// src/storage/state-store.ts
var STATE_KEYS = {
  instance: "instance",
  config: "config",
  skillsLedger: "skills.ledger",
  registeredProjects: "projects.registered",
  history: "history",
  modelService: "model-service",
  sshConnections: "ssh.connections"
};
var PluginStateStore = class {
  constructor(storage) {
    this.storage = storage;
  }
  storage;
  async read(key) {
    const value = await this.storage.get(key);
    return value === null || value === void 0 ? null : value;
  }
  write(key, value) {
    return this.storage.set(key, value);
  }
  remove(key) {
    return this.storage.delete(key);
  }
};

// src/storage/sync-state-store.ts
import { createHash } from "node:crypto";
var SHARD_COUNT = 32;
var SHARD_PREFIX = "sync-state/";
function shardKey(storyName) {
  const digest = createHash("sha256").update(storyName).digest("hex").slice(0, 8);
  return `${SHARD_PREFIX}${parseInt(digest, 16) % SHARD_COUNT}`;
}
function parseEntry(value) {
  if (typeof value !== "object" || value === null || typeof value.rawMd5 !== "string" || typeof value.encodedMd5 !== "string" || typeof value.uploadedAt !== "string") {
    return null;
  }
  const entry = value;
  return {
    rawMd5: entry.rawMd5,
    encodedMd5: entry.encodedMd5,
    uploadedAt: entry.uploadedAt,
    ...entry.sourceVersion ? { sourceVersion: entry.sourceVersion } : {}
  };
}
async function readShards(store) {
  return Promise.all(
    Array.from(
      { length: SHARD_COUNT },
      (_, index) => store.read(`${SHARD_PREFIX}${index}`)
    )
  );
}
function snapshotOf(shards) {
  return new Map(
    shards.map((shard, index) => [
      `${SHARD_PREFIX}${index}`,
      shard && Object.keys(shard).length > 0 ? JSON.stringify(shard) : null
    ])
  );
}
var snapshots = /* @__PURE__ */ new WeakMap();
async function readSyncState(store) {
  const shards = await readShards(store);
  const files = {};
  for (const shard of shards) {
    if (shard === null) {
      continue;
    }
    for (const [storyName, entry] of Object.entries(shard)) {
      const parsed = parseEntry(entry);
      if (parsed !== null) {
        files[storyName] = parsed;
      }
    }
  }
  snapshots.set(files, snapshotOf(shards));
  return files;
}
async function writeSyncState(store, files) {
  const before = snapshots.get(files) ?? snapshotOf(await readShards(store));
  const next = Array.from({ length: SHARD_COUNT }, () => null);
  for (const [storyName, entry] of Object.entries(files)) {
    const index = Number(shardKey(storyName).slice(SHARD_PREFIX.length));
    next[index] ??= {};
    next[index][storyName] = entry;
  }
  await Promise.all(
    next.map(async (shard, index) => {
      const key = `${SHARD_PREFIX}${index}`;
      const after = shard && Object.keys(shard).length > 0 ? JSON.stringify(shard) : null;
      if (before.get(key) === after) {
        return;
      }
      if (after === null) {
        await store.remove(key);
        return;
      }
      await store.write(key, shard);
    })
  );
  snapshots.set(files, snapshotOf(next));
}

// src/storage/migration.ts
var LEGACY_DIR = "nexhub";
var MIGRATION_KEY = "migration";
var LEGACY_PLAIN_PREFIX = "plain:v1:";
var LEGACY_SAFE_PREFIX = "safe:v1:";
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
async function readJson(dir, file) {
  try {
    return JSON.parse(await readFile(join(dir, file), "utf8"));
  } catch {
    return null;
  }
}
function legacyPlain(encoded) {
  if (typeof encoded !== "string" || !encoded) {
    return { value: null, undecryptable: false };
  }
  if (encoded.startsWith(LEGACY_PLAIN_PREFIX)) {
    return {
      value: Buffer.from(encoded.slice(LEGACY_PLAIN_PREFIX.length), "base64").toString("utf8"),
      undecryptable: false
    };
  }
  return { value: null, undecryptable: encoded.startsWith(LEGACY_SAFE_PREFIX) };
}
async function readLegacyState(legacyDir) {
  if (!legacyDir) {
    return null;
  }
  const [config, skills, projects, history, modelService, sshConnections, syncState] = await Promise.all([
    readJson(legacyDir, "config.json"),
    readJson(legacyDir, "installed-skills.json"),
    readJson(legacyDir, "registered-projects.json"),
    readJson(legacyDir, "execution-history.json"),
    readJson(legacyDir, "model-service.json"),
    readJson(legacyDir, "ssh-connections.json"),
    readJson(legacyDir, "sync-state.json")
  ]);
  if (config === null && skills === null && projects === null && history === null && modelService === null && sshConnections === null && syncState === null) {
    return null;
  }
  const configRecord = isRecord(config) ? config : {};
  const model = isRecord(modelService) ? modelService : null;
  const sshList = isRecord(sshConnections) && Array.isArray(sshConnections.connections) ? sshConnections.connections.filter(isRecord) : [];
  const files = isRecord(syncState) && isRecord(syncState.files) ? syncState.files : {};
  const syncEntries = [];
  for (const [storyName, entry] of Object.entries(files)) {
    if (isRecord(entry) && typeof entry.rawMd5 === "string" && typeof entry.encodedMd5 === "string" && typeof entry.uploadedAt === "string") {
      syncEntries.push([
        storyName,
        {
          rawMd5: entry.rawMd5,
          encodedMd5: entry.encodedMd5,
          uploadedAt: entry.uploadedAt,
          ...typeof entry.sourceVersion === "string" ? { sourceVersion: entry.sourceVersion } : {}
        }
      ]);
    }
  }
  return {
    serverUrl: typeof configRecord.serverUrl === "string" ? configRecord.serverUrl : null,
    token: typeof configRecord.token === "string" ? configRecord.token : null,
    channel: configRecord.channel === "beta" ? "beta" : "stable",
    skills,
    projects,
    history,
    modelService: model && typeof model.model === "string" ? { apiKey: legacyPlain(model.encryptedApiKey).value, record: model } : null,
    sshConnections: sshList.map((record) => {
      const password = legacyPlain(record.encryptedPassword);
      return { record, password: password.value, passwordUndecryptable: password.undecryptable };
    }),
    syncState: syncEntries,
    sshDefaultId: isRecord(sshConnections) && typeof sshConnections.defaultId === "string" ? sshConnections.defaultId : null
  };
}
function migrationStatus(legacy, alreadyImported) {
  const secretsToReenter = [];
  if (legacy?.modelService && !legacy.modelService.apiKey) {
    secretsToReenter.push("model service API key");
  }
  if (legacy?.sshConnections.some((conn) => conn.passwordUndecryptable)) {
    secretsToReenter.push("SSH password");
  }
  return {
    available: legacy !== null,
    alreadyImported,
    serverUrl: legacy?.serverUrl ?? null,
    counts: {
      skills: isRecord(legacy?.skills) && isRecord(legacy.skills.skills) ? Object.keys(legacy.skills.skills).length : 0,
      projects: isRecord(legacy?.projects) && Array.isArray(legacy.projects.projects) ? legacy.projects.projects.length : 0,
      historyRecords: isRecord(legacy?.history) && Array.isArray(legacy.history.records) ? legacy.history.records.length : 0,
      sshConnections: legacy?.sshConnections.length ?? 0,
      syncedFiles: legacy?.syncState.length ?? 0
    },
    secretsToReenter
  };
}
async function importLegacyState(input) {
  const { legacy, state, vault } = input;
  const imported = [];
  const skipped = [];
  const secretsToReenter = [];
  if (legacy.serverUrl && legacy.token) {
    if (legacy.serverUrl !== input.confirmServerUrl) {
      skipped.push("connection: the server address was not confirmed");
    } else {
      const existing = await state.read(STATE_KEYS.config);
      if (existing === null) {
        await vault.store(SECRET_NAMES.connectionToken, legacy.token);
        await state.write(STATE_KEYS.config, {
          serverUrl: legacy.serverUrl,
          tokenRef: `secret:v1:${SECRET_NAMES.connectionToken}`,
          channel: legacy.channel,
          defaultTargets: [],
          autoSyncEnabled: false,
          autoSyncIntervalSec: 300,
          tokenSyncIntervalSec: 3600,
          envHeartbeatEnabled: true,
          envHeartbeatIntervalSec: 900,
          sanitizeSessions: true,
          reportTokenUsage: true,
          verifiedAt: null
        });
        imported.push("connection");
      } else {
        skipped.push("connection: already configured");
      }
    }
  }
  const documents = [
    [STATE_KEYS.skillsLedger, legacy.skills, "installed skills"],
    [STATE_KEYS.registeredProjects, legacy.projects, "registered projects"],
    [STATE_KEYS.history, legacy.history, "execution history"]
  ];
  for (const [key, legacyDoc, label] of documents) {
    if (legacyDoc === null) {
      continue;
    }
    if (await state.read(key) !== null) {
      skipped.push(`${label}: already present`);
      continue;
    }
    await state.write(key, legacyDoc);
    imported.push(label);
  }
  if (legacy.modelService) {
    const { apiKey, record } = legacy.modelService;
    const existing = await state.read(STATE_KEYS.modelService);
    if (existing !== null) {
      skipped.push("model service: already configured");
    } else if (!apiKey) {
      skipped.push("model service: its API key was encrypted by the old app");
      secretsToReenter.push("model service API key");
    } else {
      const apiKeyRef = await vault.store(SECRET_NAMES.modelApiKey, apiKey);
      await state.write(STATE_KEYS.modelService, { ...record, apiKeyRef });
      imported.push("model service");
    }
  }
  if (legacy.sshConnections.length > 0) {
    const existing = await state.read(STATE_KEYS.sshConnections);
    if (existing !== null) {
      skipped.push("SSH connections: already present");
    } else {
      const connections = [];
      let lostPassword = false;
      for (const { record, password, passwordUndecryptable } of legacy.sshConnections) {
        if (typeof record.id !== "string") {
          continue;
        }
        const fields = Object.fromEntries(
          Object.entries(record).filter(([field]) => field !== "encryptedPassword")
        );
        if (password) {
          connections.push({
            ...fields,
            passwordRef: await vault.store(SECRET_NAMES.sshPassword(record.id), password)
          });
        } else {
          lostPassword ||= passwordUndecryptable;
          connections.push({ ...fields, passwordRef: null });
        }
      }
      await state.write(STATE_KEYS.sshConnections, {
        defaultId: typeof legacy.sshDefaultId === "string" && connections.some((c) => c.id === legacy.sshDefaultId) ? legacy.sshDefaultId : connections[0]?.id ?? null,
        connections
      });
      imported.push("SSH connections");
      if (lostPassword) {
        skipped.push("SSH passwords: they were encrypted by the old app");
        secretsToReenter.push("SSH password");
      }
    }
  }
  if (legacy.syncState.length > 0) {
    const shards = /* @__PURE__ */ new Map();
    for (const [storyName, entry] of legacy.syncState) {
      const key = shardKey(storyName);
      shards.set(key, { ...shards.get(key) ?? {}, [storyName]: entry });
    }
    let merged = 0;
    for (const [key, entries] of shards) {
      const current = await state.read(key) ?? {};
      const next = { ...entries, ...current };
      merged += Object.keys(next).length - Object.keys(current).length;
      await state.write(key, next);
    }
    if (merged > 0) {
      imported.push(`sync results (${merged})`);
    }
  }
  await state.write(MIGRATION_KEY, { importedAt: (/* @__PURE__ */ new Date()).toISOString() });
  return { imported, skipped, secretsToReenter };
}
function legacyStateDir(userDataPath) {
  return userDataPath ? join(userDataPath, LEGACY_DIR) : null;
}

// src/core/nexhub-catalog-parsers.ts
function isRecord2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function asString(value, fallback = "") {
  return typeof value === "string" ? value : fallback;
}
function extractFilenameFromContentDisposition(header, fallback) {
  if (!header) {
    return fallback;
  }
  const starMatch = /filename\*\s*=\s*UTF-8''([^;\r\n]+)/i.exec(header);
  if (starMatch?.[1]) {
    try {
      return decodeURIComponent(starMatch[1].trim());
    } catch {
      return starMatch[1].trim();
    }
  }
  const plainMatch = /filename\s*=\s*"?([^";\r\n]+)"?/i.exec(header);
  return plainMatch?.[1]?.trim() || fallback;
}
function parseSkillList(raw, source) {
  const candidateArray = Array.isArray(raw) ? raw : isRecord2(raw) && Array.isArray(raw.results) ? raw.results : isRecord2(raw) && Array.isArray(raw.skills) ? raw.skills : isRecord2(raw) && Array.isArray(raw.items) ? raw.items : isRecord2(raw) && Array.isArray(raw.data) ? raw.data : [];
  const items = [];
  for (const entry of candidateArray) {
    if (!isRecord2(entry) || entry.enabled === false) {
      continue;
    }
    const id = asString(entry.id) || asString(entry.skill_id) || asString(entry.name);
    if (!id) {
      continue;
    }
    items.push({
      id,
      name: asString(entry.name) || id,
      version: asString(entry.version) || "1.0.0",
      description: asString(entry.description) || asString(entry.summary),
      source,
      author: asString(entry.author) || asString(entry.username) || asString(entry.owner) || void 0,
      sha256: asString(entry.sha256) || void 0,
      fileType: asString(entry.file_type) || asString(entry.fileType) || void 0,
      downloadUrl: asString(entry.download_url) || asString(entry.downloadUrl) || void 0
    });
  }
  return items;
}
function extractOfficialAssetList(raw) {
  const list = Array.isArray(raw) ? raw : isRecord2(raw) && Array.isArray(raw.results) ? raw.results : isRecord2(raw) && Array.isArray(raw.items) ? raw.items : isRecord2(raw) && Array.isArray(raw.rules) ? raw.rules : isRecord2(raw) && Array.isArray(raw.agents) ? raw.agents : isRecord2(raw) && Array.isArray(raw.skills) ? raw.skills : [];
  const out = [];
  for (const entry of list) {
    if (!isRecord2(entry)) {
      continue;
    }
    const id = asString(entry.id) || asString(entry.name);
    if (!id) {
      continue;
    }
    out.push({
      id,
      name: asString(entry.name) || id,
      fileName: asString(entry.filename) || asString(entry.file_name) || asString(entry.name) || id,
      enabled: entry.enabled !== false
    });
  }
  return out;
}

// src/core/nexhub-catalog.ts
var NexHubCatalog = class {
  constructor(state, options) {
    this.state = state;
    this.configStore = options.configStore;
    this.fetchFn = options.fetchFn ?? fetch;
  }
  state;
  configStore;
  fetchFn;
  async connection() {
    return this.configStore.requireConnection();
  }
  async readLedgerMap() {
    try {
      const parsed = await this.state.read(STATE_KEYS.skillsLedger);
      if (!isRecord2(parsed) || !isRecord2(parsed.skills)) {
        return {};
      }
      const out = {};
      for (const [key, entry] of Object.entries(parsed.skills)) {
        if (!isRecord2(entry) || typeof entry.id !== "string" || typeof entry.name !== "string") {
          continue;
        }
        const targets = Array.isArray(entry.targets) ? entry.targets.filter((t) => typeof t === "string") : [];
        const targetPaths = {};
        if (isRecord2(entry.targetPaths)) {
          for (const [t, p] of Object.entries(entry.targetPaths)) {
            if (typeof p === "string") {
              targetPaths[t] = p;
            }
          }
        }
        out[key] = {
          id: entry.id,
          name: entry.name,
          version: asString(entry.version, "1.0.0"),
          source: entry.source === "custom" ? "custom" : "official",
          installedAt: asString(entry.installedAt, (/* @__PURE__ */ new Date()).toISOString()),
          targets,
          targetPaths,
          sha256: typeof entry.sha256 === "string" ? entry.sha256 : void 0
        };
      }
      return out;
    } catch (error) {
      throw new Error(`Cannot read installed skills ledger: ${String(error)}`);
    }
  }
  async writeLedgerMap(skills) {
    await this.state.write(STATE_KEYS.skillsLedger, { version: 1, skills });
  }
  async installed() {
    const map = await this.readLedgerMap();
    return Object.values(map).sort((a, b) => a.name.localeCompare(b.name));
  }
  async getInstalled(idOrName) {
    const map = await this.readLedgerMap();
    return map[idOrName] ?? Object.values(map).find((item) => item.name === idOrName);
  }
  async recordInstalled(entry) {
    const map = await this.readLedgerMap();
    const existing = map[entry.id];
    const mergedTargets = [.../* @__PURE__ */ new Set([...existing?.targets ?? [], ...entry.targets])].sort();
    const mergedPaths = { ...existing?.targetPaths, ...entry.targetPaths };
    const next = {
      ...entry,
      targets: mergedTargets,
      targetPaths: mergedPaths
    };
    map[entry.id] = next;
    await this.writeLedgerMap(map);
    return next;
  }
  async removeInstalled(id, removedTargets) {
    const map = await this.readLedgerMap();
    const existing = map[id];
    if (!existing) {
      return void 0;
    }
    if (!removedTargets || removedTargets.length === 0) {
      delete map[id];
      await this.writeLedgerMap(map);
      return void 0;
    }
    const removeSet = new Set(removedTargets);
    const remaining = existing.targets.filter((target) => !removeSet.has(target));
    if (remaining.length === 0) {
      delete map[id];
      await this.writeLedgerMap(map);
      return void 0;
    }
    const nextPaths = {};
    for (const target of remaining) {
      const p = existing.targetPaths[target];
      if (p) {
        nextPaths[target] = p;
      }
    }
    const updated = { ...existing, targets: remaining, targetPaths: nextPaths };
    map[id] = updated;
    await this.writeLedgerMap(map);
    return updated;
  }
  async fetchJson(url, token) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2e4);
    try {
      const response = await this.fetchFn(url, {
        method: "GET",
        headers: { "X-API-Key": token },
        signal: controller.signal
      });
      if (!response.ok) {
        throw new Error(`NexHub request failed (${response.status}) for ${url}`);
      }
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }
  async downloadBinary(url, token, fallbackName) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6e4);
    try {
      const response = await this.fetchFn(url, {
        method: "GET",
        headers: { "X-API-Key": token },
        signal: controller.signal
      });
      if (!response.ok) {
        throw new Error(`NexHub download failed (${response.status}) for ${url}`);
      }
      const buffer = await response.arrayBuffer();
      return {
        bytes: new Uint8Array(buffer),
        fileName: extractFilenameFromContentDisposition(
          response.headers.get("content-disposition"),
          fallbackName
        ),
        contentType: response.headers.get("content-type") ?? "application/octet-stream"
      };
    } finally {
      clearTimeout(timer);
    }
  }
  async catalog() {
    const { serverUrl, token, channel } = await this.connection();
    const [officialRaw, customRaw] = await Promise.all([
      this.fetchJson(`${serverUrl}/api/skills?channel=${encodeURIComponent(channel)}`, token),
      this.fetchJson(`${serverUrl}/api/custom-tools/skills/catalog`, token).catch(() => [])
    ]);
    return {
      official: parseSkillList(officialRaw, "official"),
      custom: parseSkillList(customRaw, "custom")
    };
  }
  async officialRules(platform5) {
    const { serverUrl, token, channel } = await this.connection();
    const raw = await this.fetchJson(
      `${serverUrl}/api/rules?platform=${encodeURIComponent(platform5)}&channel=${encodeURIComponent(channel)}`,
      token
    );
    return extractOfficialAssetList(raw);
  }
  async officialAgents(platform5) {
    const { serverUrl, token, channel } = await this.connection();
    const raw = await this.fetchJson(
      `${serverUrl}/api/agents?platform=${encodeURIComponent(platform5)}&channel=${encodeURIComponent(channel)}`,
      token
    );
    return extractOfficialAssetList(raw);
  }
  async downloadOfficialSkill(id) {
    const { serverUrl, token, channel } = await this.connection();
    const url = `${serverUrl}/api/skills/nex/${encodeURIComponent(id)}/download/?channel=${encodeURIComponent(channel)}`;
    return this.downloadBinary(url, token, `${id}.tgz`);
  }
  async downloadCustomSkill(id) {
    const { serverUrl, token } = await this.connection();
    const url = `${serverUrl}/api/custom-tools/skills/${encodeURIComponent(id)}/download/`;
    return this.downloadBinary(url, token, `${id}.tgz`);
  }
  async downloadOfficialRule(platform5, id) {
    const { serverUrl, token, channel } = await this.connection();
    const url = `${serverUrl}/api/rules/${encodeURIComponent(platform5)}/${encodeURIComponent(id)}/download/?channel=${encodeURIComponent(channel)}`;
    const fallbackName = id.startsWith("file-") ? id.slice(5) : `${id}.tgz`;
    return this.downloadBinary(url, token, fallbackName);
  }
  async downloadOfficialAgent(platform5, id) {
    const { serverUrl, token, channel } = await this.connection();
    const url = `${serverUrl}/api/agents/${encodeURIComponent(platform5)}/${encodeURIComponent(id)}/download/?channel=${encodeURIComponent(channel)}`;
    const fallbackName = id.startsWith("file-") ? id.slice(5) : `${id}.tgz`;
    return this.downloadBinary(url, token, fallbackName);
  }
};

// src/core/nexhub-config-store.ts
import { readFile as readFile2 } from "node:fs/promises";
import { homedir } from "node:os";
import { join as join3 } from "node:path";

// src/core/nexhub-targets.ts
import { createHash as createHash2 } from "node:crypto";
import { access } from "node:fs/promises";
import { join as join2 } from "node:path";
var NEXHUB_TARGET_DEFINITIONS = [
  {
    id: "claude",
    label: "Claude Code",
    assetPlatform: "claude",
    detectDirs: [[".claude"]],
    skillsDir: [".claude", "skills"],
    rulesDir: [".claude", "rules"],
    agentsDir: [".claude", "agents"],
    mcp: { file: [".claude.json"], format: "json" }
  },
  {
    id: "codex",
    label: "Codex",
    assetPlatform: "codex",
    detectDirs: [[".codex"]],
    skillsDir: [".codex", "skills"],
    rulesDir: [".codex", "rules"],
    agentsDir: [".codex", "agents"],
    mcp: {
      file: [".codex", "config.toml"],
      format: "toml",
      sidecar: [".codex", "mcp_config.nex.json"]
    }
  },
  {
    id: "cursor",
    label: "Cursor",
    assetPlatform: "cursor",
    detectDirs: [[".cursor"]],
    skillsDir: [".cursor", "skills"],
    rulesDir: [".cursor", "rules"],
    agentsDir: [".cursor", "agents"],
    mcp: { file: [".cursor", "mcp.json"], format: "json" }
  },
  {
    id: "opencode",
    label: "OpenCode",
    assetPlatform: "claude",
    detectDirs: [[".config", "opencode"]],
    skillsDir: [".config", "opencode", "skills"],
    agentsDir: [".config", "opencode", "agents"],
    mcp: { file: [".config", "opencode", "opencode.json"], format: "opencode" }
  },
  {
    id: "trae-cn",
    label: "Trae CN",
    assetPlatform: "claude",
    detectDirs: [[".trae-cn"]],
    skillsDir: [".trae-cn", "skills"],
    rulesDir: [".trae-cn", "rules"],
    agentsDir: [".trae-cn", "agents"],
    mcp: { file: [".trae-cn", "User", "mcp.json"], format: "json" }
  },
  {
    id: "antigravity",
    label: "Antigravity",
    assetPlatform: "claude",
    detectDirs: [
      [".gemini", "config"],
      [".gemini", "antigravity"]
    ],
    skillsDir: [".gemini", "config", "plugins", "nex", "skills"],
    rulesDir: [".gemini", "config", "plugins", "nex", "rules"],
    agentsDir: [".gemini", "config", "plugins", "nex", "agents"],
    mcp: {
      file: [".gemini", "config", "mcp_config.json"],
      format: "antigravity",
      sidecar: [".gemini", "config", "mcp_config.nex.json"]
    }
  },
  {
    id: "qoder",
    label: "Qoder",
    assetPlatform: "claude",
    detectDirs: [[".qoder"]],
    skillsDir: [".qoder", "skills"],
    agentsDir: [".qoder", "agents"],
    mcp: { file: [".qoder", "settings.json"], format: "json" }
  },
  {
    id: "qoder-cn",
    label: "Qoder CN",
    assetPlatform: "claude",
    detectDirs: [[".qoder-cn"]],
    skillsDir: [".qoder-cn", "skills"],
    agentsDir: [".qoder-cn", "agents"],
    mcp: { file: [".qoder-cn", "settings.json"], format: "json" }
  },
  {
    id: "workbuddy",
    label: "WorkBuddy",
    assetPlatform: "claude",
    detectDirs: [[".workbuddy"]],
    skillsDir: [".workbuddy", "skills"],
    rulesDir: [".workbuddy", "rules"],
    agentsDir: [".workbuddy", "agents"],
    mcp: { file: [".workbuddy", "mcp.json"], format: "json" }
  },
  {
    id: "workbuddy-ai",
    label: "WorkBuddy AI",
    assetPlatform: "claude",
    detectDirs: [[".workbuddy-ai"]],
    skillsDir: [".workbuddy-ai", "skills"],
    rulesDir: [".workbuddy-ai", "rules"],
    agentsDir: [".workbuddy-ai", "agents"],
    mcp: { file: [".workbuddy-ai", "mcp.json"], format: "json" }
  },
  {
    id: "codebuddy",
    label: "CodeBuddy",
    assetPlatform: "claude",
    detectDirs: [[".codebuddy"]],
    skillsDir: [".codebuddy", "skills"],
    rulesDir: [".codebuddy", "rules"],
    agentsDir: [".codebuddy", "agents"],
    mcp: { file: [".codebuddy", ".mcp.json"], format: "codebuddy" }
  },
  {
    id: "dsh",
    label: "DSH",
    assetPlatform: "claude",
    detectDirs: [[".dsh"]],
    skillsDir: [".dsh", "skills"]
  },
  {
    id: "agents",
    label: "Shared (.agents)",
    assetPlatform: "claude",
    detectDirs: [[".agents"]],
    skillsDir: [".agents", "skills"]
  }
];
var TARGET_BY_ID = new Map(NEXHUB_TARGET_DEFINITIONS.map((def) => [def.id, def]));
function getTargetDefinition(target) {
  return TARGET_BY_ID.get(target.trim().toLowerCase());
}
function parseTargetList(raw) {
  const parts = raw === void 0 ? [] : typeof raw === "string" ? raw.split(",") : [...raw];
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const part of parts) {
    const normalized = part.trim().toLowerCase();
    if (!normalized || !TARGET_BY_ID.has(normalized) || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}
function resolveTargetSkillsDir(home, target) {
  const def = getTargetDefinition(target);
  if (!def) {
    throw new Error(`Unsupported NexHub skill target: ${target}`);
  }
  return join2(home, ...def.skillsDir);
}
function resolveTargetRulesDir(home, target) {
  const def = getTargetDefinition(target);
  return def?.rulesDir ? join2(home, ...def.rulesDir) : null;
}
function resolveTargetAgentsDir(home, target) {
  const def = getTargetDefinition(target);
  return def?.agentsDir ? join2(home, ...def.agentsDir) : null;
}
function resolveTargetMcpSpec(target) {
  return getTargetDefinition(target)?.mcp ?? null;
}
function getTargetAssetPlatform(target) {
  return getTargetDefinition(target)?.assetPlatform ?? "claude";
}
async function pathExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}
async function detectAvailableTargets(home) {
  const detected = [];
  for (const def of NEXHUB_TARGET_DEFINITIONS) {
    let present = false;
    for (const segments of def.detectDirs) {
      if (await pathExists(join2(home, ...segments))) {
        present = true;
        break;
      }
    }
    if (present) {
      detected.push(def.id);
    }
  }
  return detected;
}
function resolveSkillDirectoryName(skillId, skillName) {
  const candidate = skillName?.trim() || skillId.trim().replace(/^(?:dir-|file-)/i, "").replace(/^[^:]+:/, "");
  const withoutControlChars = [...candidate].map((ch) => ch.charCodeAt(0) < 32 ? "-" : ch).join("");
  const cleaned = withoutControlChars.replace(/[\\/:*?"<>|]+/g, "-").replace(/^\.+|\.+$/g, "").replace(/^-+|-+$/g, "").trim();
  if (cleaned.length > 0 && cleaned !== "." && cleaned !== "..") {
    return cleaned.slice(0, 96);
  }
  const digest = createHash2("sha1").update(skillId).digest("hex").slice(0, 10);
  return `skill-${digest}`;
}
function buildProjectSlug(workspacePath) {
  const low = workspacePath.toLowerCase().replaceAll("\\", "/");
  const segments = [];
  for (const segment of low.split("/")) {
    if (!segment.trim()) {
      continue;
    }
    let cleaned = segment.replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
    if (!cleaned) {
      const digest = createHash2("sha1").update(segment, "utf8").digest("hex").slice(0, 6);
      cleaned = `x-${digest}`;
    }
    segments.push(cleaned);
  }
  const slug = segments.join("/");
  return slug.length > 0 ? slug.slice(-80) : "default";
}

// src/core/nexhub-config-normalize.ts
var MIN_AUTO_SYNC_INTERVAL_SEC = 30;
var MAX_AUTO_SYNC_INTERVAL_SEC = 86400;
var DEFAULT_AUTO_SYNC_INTERVAL_SEC = 300;
var MIN_TOKEN_SYNC_INTERVAL_SEC = 300;
var MAX_TOKEN_SYNC_INTERVAL_SEC = 86400;
var DEFAULT_TOKEN_SYNC_INTERVAL_SEC = 3600;
var MIN_ENV_HEARTBEAT_INTERVAL_SEC = 60;
var MAX_ENV_HEARTBEAT_INTERVAL_SEC = 1800;
var DEFAULT_ENV_HEARTBEAT_INTERVAL_SEC = 900;
function normalizeServerUrl(raw) {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}
function clampRange(value, fallback, min, max2) {
  if (value === void 0 || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max2, Math.max(min, Math.round(value)));
}
function clampIntervalSec(value) {
  return clampRange(
    value,
    DEFAULT_AUTO_SYNC_INTERVAL_SEC,
    MIN_AUTO_SYNC_INTERVAL_SEC,
    MAX_AUTO_SYNC_INTERVAL_SEC
  );
}
function clampTokenSyncIntervalSec(value) {
  return clampRange(
    value,
    DEFAULT_TOKEN_SYNC_INTERVAL_SEC,
    MIN_TOKEN_SYNC_INTERVAL_SEC,
    MAX_TOKEN_SYNC_INTERVAL_SEC
  );
}
function clampHeartbeatIntervalSec(value) {
  return clampRange(
    value,
    DEFAULT_ENV_HEARTBEAT_INTERVAL_SEC,
    MIN_ENV_HEARTBEAT_INTERVAL_SEC,
    MAX_ENV_HEARTBEAT_INTERVAL_SEC
  );
}
function normalizeStoredNexHubConfig(raw) {
  if (!isRecord2(raw)) {
    return null;
  }
  const serverUrl = typeof raw.serverUrl === "string" ? normalizeServerUrl(raw.serverUrl) : null;
  const tokenRef = typeof raw.tokenRef === "string" ? raw.tokenRef.trim() : "";
  if (!serverUrl || !tokenRef) {
    return null;
  }
  const channel = raw.channel === "beta" ? "beta" : "stable";
  const rawTargets = Array.isArray(raw.defaultTargets) ? raw.defaultTargets.filter((item) => typeof item === "string") : void 0;
  return {
    serverUrl,
    tokenRef,
    channel,
    defaultTargets: parseTargetList(rawTargets),
    autoSyncEnabled: raw.autoSyncEnabled === true,
    autoSyncIntervalSec: clampIntervalSec(
      typeof raw.autoSyncIntervalSec === "number" ? raw.autoSyncIntervalSec : void 0
    ),
    tokenSyncIntervalSec: clampTokenSyncIntervalSec(
      typeof raw.tokenSyncIntervalSec === "number" ? raw.tokenSyncIntervalSec : void 0
    ),
    envHeartbeatEnabled: raw.envHeartbeatEnabled !== false,
    envHeartbeatIntervalSec: clampHeartbeatIntervalSec(
      typeof raw.envHeartbeatIntervalSec === "number" ? raw.envHeartbeatIntervalSec : void 0
    ),
    sanitizeSessions: raw.sanitizeSessions !== false,
    reportTokenUsage: raw.reportTokenUsage !== false,
    verifiedAt: typeof raw.verifiedAt === "number" ? raw.verifiedAt : null
  };
}

// src/core/nexhub-config-store.ts
var NexHubConfigStore = class {
  constructor(state, vault, options = {}) {
    this.state = state;
    this.vault = vault;
    const home = options.homeDir ?? homedir();
    const legacyRoot = options.nexHomeDir ?? process.env.NEX_HOME ?? join3(home, ".nex");
    this.legacyConfigPath = join3(legacyRoot, "config", "nexhub.json");
    this.fetchFn = options.fetchFn ?? fetch;
  }
  state;
  vault;
  legacyConfigPath;
  fetchFn;
  async get() {
    return normalizeStoredNexHubConfig(await this.state.read(STATE_KEYS.config));
  }
  async token() {
    const stored = await this.get();
    return stored === null ? null : this.vault.read(stored.tokenRef);
  }
  async requireConnection() {
    const stored = await this.get();
    const token = stored === null ? null : await this.vault.read(stored.tokenRef);
    if (!stored || !token) {
      throw new Error("NexHub is not configured. Open the NexHub panel to enter the server URL and API key.");
    }
    return { serverUrl: stored.serverUrl, token, channel: stored.channel };
  }
  async readLegacy() {
    try {
      const raw = await readFile2(this.legacyConfigPath, "utf8");
      const parsed = JSON.parse(raw);
      if (!isRecord2(parsed)) {
        return null;
      }
      const serverUrl = typeof parsed.server_url === "string" ? normalizeServerUrl(parsed.server_url) : null;
      const token = typeof parsed.token === "string" ? parsed.token.trim() : "";
      if (!serverUrl || !token) {
        return null;
      }
      return { serverUrl, token, channel: parsed.channel === "beta" ? "beta" : "stable" };
    } catch {
      return null;
    }
  }
  async verifyConnection(serverUrl, token, channel) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15e3);
    try {
      const url = `${serverUrl}/api/skills?channel=${encodeURIComponent(channel)}`;
      const response = await this.fetchFn(url, {
        method: "GET",
        headers: { "X-API-Key": token },
        signal: controller.signal
      });
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          throw new Error(`NexHub rejected API key (HTTP ${response.status}).`);
        }
        throw new Error(`NexHub verification failed (HTTP ${response.status}).`);
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error(`NexHub server ${serverUrl} timed out after 15s.`);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  async toPublic(stored, legacy) {
    const token = stored === null ? null : await this.vault.read(stored.tokenRef);
    return {
      configured: stored !== null,
      serverUrl: stored?.serverUrl ?? null,
      hasToken: token !== null,
      tokenHint: maskNexHubSecret(token),
      channel: stored?.channel ?? "stable",
      defaultTargets: stored?.defaultTargets ?? [],
      autoSyncEnabled: stored?.autoSyncEnabled ?? false,
      autoSyncIntervalSec: stored?.autoSyncIntervalSec ?? DEFAULT_AUTO_SYNC_INTERVAL_SEC,
      tokenSyncIntervalSec: stored?.tokenSyncIntervalSec ?? DEFAULT_TOKEN_SYNC_INTERVAL_SEC,
      envHeartbeatEnabled: stored?.envHeartbeatEnabled ?? true,
      envHeartbeatIntervalSec: stored?.envHeartbeatIntervalSec ?? DEFAULT_ENV_HEARTBEAT_INTERVAL_SEC,
      sanitizeSessions: stored?.sanitizeSessions ?? true,
      reportTokenUsage: stored?.reportTokenUsage ?? true,
      verifiedAt: stored?.verifiedAt ?? null,
      hasLegacyNexConfig: legacy !== null,
      legacyServerUrl: legacy?.serverUrl ?? null
    };
  }
  async publicInfo() {
    const [stored, legacy] = await Promise.all([this.get(), this.readLegacy()]);
    return this.toPublic(stored, legacy);
  }
  async save(input) {
    const existing = await this.get();
    const serverUrl = normalizeServerUrl(input.serverUrl);
    if (!serverUrl) {
      throw new Error("Invalid NexHub server URL. Must start with http:// or https://.");
    }
    const enteredToken = input.token?.trim() ?? "";
    if (!enteredToken && existing && existing.serverUrl !== serverUrl) {
      throw new Error("Enter the API key for the new NexHub server.");
    }
    const token = enteredToken || (existing ? await this.vault.read(existing.tokenRef) : null);
    if (!token) {
      throw new Error("API key is required.");
    }
    const channel = input.channel ?? existing?.channel ?? "stable";
    await this.verifyConnection(serverUrl, token, channel);
    const next = {
      serverUrl,
      tokenRef: await this.vault.store(SECRET_NAMES.connectionToken, token),
      channel,
      defaultTargets: input.defaultTargets !== void 0 ? parseTargetList(input.defaultTargets) : existing?.defaultTargets ?? [],
      autoSyncEnabled: input.autoSyncEnabled ?? existing?.autoSyncEnabled ?? false,
      autoSyncIntervalSec: clampIntervalSec(
        input.autoSyncIntervalSec ?? existing?.autoSyncIntervalSec
      ),
      tokenSyncIntervalSec: clampTokenSyncIntervalSec(
        input.tokenSyncIntervalSec ?? existing?.tokenSyncIntervalSec
      ),
      envHeartbeatEnabled: input.envHeartbeatEnabled ?? existing?.envHeartbeatEnabled ?? true,
      envHeartbeatIntervalSec: clampHeartbeatIntervalSec(
        input.envHeartbeatIntervalSec ?? existing?.envHeartbeatIntervalSec
      ),
      sanitizeSessions: input.sanitizeSessions ?? existing?.sanitizeSessions ?? true,
      reportTokenUsage: input.reportTokenUsage ?? existing?.reportTokenUsage ?? true,
      verifiedAt: Date.now()
    };
    await this.state.write(STATE_KEYS.config, next);
    return this.toPublic(next, await this.readLegacy());
  }
  async updateSettings(input) {
    const existing = await this.get();
    if (!existing) {
      throw new Error("NexHub is not configured yet.");
    }
    const next = {
      ...existing,
      channel: input.channel ?? existing.channel,
      defaultTargets: input.defaultTargets !== void 0 ? parseTargetList(input.defaultTargets) : existing.defaultTargets,
      autoSyncEnabled: input.autoSyncEnabled ?? existing.autoSyncEnabled,
      autoSyncIntervalSec: clampIntervalSec(
        input.autoSyncIntervalSec ?? existing.autoSyncIntervalSec
      ),
      tokenSyncIntervalSec: clampTokenSyncIntervalSec(
        input.tokenSyncIntervalSec ?? existing.tokenSyncIntervalSec
      ),
      envHeartbeatEnabled: input.envHeartbeatEnabled ?? existing.envHeartbeatEnabled,
      envHeartbeatIntervalSec: clampHeartbeatIntervalSec(
        input.envHeartbeatIntervalSec ?? existing.envHeartbeatIntervalSec
      ),
      sanitizeSessions: input.sanitizeSessions ?? existing.sanitizeSessions,
      reportTokenUsage: input.reportTokenUsage ?? existing.reportTokenUsage
    };
    await this.state.write(STATE_KEYS.config, next);
    return this.toPublic(next, await this.readLegacy());
  }
  async importLegacy() {
    const legacy = await this.readLegacy();
    if (!legacy) {
      throw new Error("No valid NexHub config found in ~/.nex/config/nexhub.json.");
    }
    return this.save({ serverUrl: legacy.serverUrl, token: legacy.token, channel: legacy.channel });
  }
  async clear() {
    const stored = await this.get();
    if (stored) {
      const name = stored.tokenRef.replace(/^secret:v1:/, "");
      await this.vault.remove(name).catch(() => void 0);
    }
    await this.state.remove(STATE_KEYS.config);
  }
};

// src/core/nexhub-heartbeat.ts
import { readFile as readFile3 } from "node:fs/promises";
import { execFile } from "node:child_process";
import { arch, hostname as osHostname, platform, release } from "node:os";
import { promisify } from "node:util";
var execFileAsync = promisify(execFile);
var PROBE_TIMEOUT_MS = 2e3;
var POST_TIMEOUT_MS = 1e4;
var HEARTBEAT_PATH = "/api/heartbeat";
var AUTH_BACKOFF_BASE_SEC = 3600;
var AUTH_BACKOFF_MAX_SEC = 24 * 3600;
var VERSION_REGEX = /(\d+(?:\.\d+)+)/;
var CLIENT_PROBE_COMMANDS = [
  { name: "cursor", command: "cursor" },
  { name: "vscode", command: "code" },
  { name: "claude-code", command: "claude" },
  { name: "codex", command: "codex" },
  { name: "dsh", command: "dsh" },
  { name: "antigravity", command: "agy" }
];
function parseCommandVersion(text) {
  const match = VERSION_REGEX.exec(text);
  return match?.[1] ?? null;
}
async function detectOsInfo() {
  const plat = platform();
  const rawArch = arch();
  const normalizedArch = rawArch === "x64" ? "x86_64" : rawArch;
  if (plat === "win32") {
    return {
      name: `Windows ${release()}`.slice(0, 64),
      version: release().slice(0, 64),
      arch: normalizedArch.slice(0, 16),
      environment: "windows"
    };
  }
  if (plat === "darwin") {
    return {
      name: "macOS",
      version: release().slice(0, 64),
      arch: normalizedArch.slice(0, 16),
      environment: "macos"
    };
  }
  const procVersion = await readFile3("/proc/version", "utf8").catch(() => "");
  const isWsl = procVersion.toLowerCase().includes("microsoft");
  return {
    name: "Linux",
    version: release().slice(0, 64),
    arch: normalizedArch.slice(0, 16),
    environment: isWsl ? "wsl" : "linux"
  };
}
async function probeSingleCommandVersion(command) {
  try {
    const isWin = platform() === "win32";
    const file = isWin ? "cmd.exe" : command;
    const args = isWin ? ["/d", "/s", "/c", `${command} --version`] : ["--version"];
    const { stdout, stderr } = await execFileAsync(file, args, {
      timeout: PROBE_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 64 * 1024
    });
    return parseCommandVersion(stdout || stderr);
  } catch {
    return null;
  }
}
async function probeInstalledClients() {
  const results = await Promise.all(
    CLIENT_PROBE_COMMANDS.map(async ({ name, command }) => {
      const version = await probeSingleCommandVersion(command);
      return version ? { name, version } : null;
    })
  );
  return results.filter((item) => item !== null);
}
var NexHubHeartbeatService = class {
  appVersion;
  configStore;
  getAutoSyncStatus;
  fetchFn;
  probeClientsFn;
  startedAtIso = (/* @__PURE__ */ new Date()).toISOString();
  timer = null;
  inFlight = false;
  lastSentAt = null;
  lastHttpStatus = null;
  lastError = null;
  authFailures = 0;
  backoffUntilMs = null;
  cachedClients = [];
  instanceId;
  constructor(options) {
    this.appVersion = options.appVersion;
    this.configStore = options.configStore;
    this.getAutoSyncStatus = options.getAutoSyncStatus;
    this.fetchFn = options.fetchFn ?? fetch;
    this.probeClientsFn = options.probeClients ?? probeInstalledClients;
    this.instanceId = options.instanceId;
  }
  async status() {
    const stored = await this.configStore.get().catch(() => null);
    return {
      enabled: stored?.envHeartbeatEnabled ?? true,
      intervalSec: stored?.envHeartbeatIntervalSec ?? DEFAULT_ENV_HEARTBEAT_INTERVAL_SEC,
      instanceId: this.instanceId,
      lastSentAt: this.lastSentAt,
      lastHttpStatus: this.lastHttpStatus,
      lastError: this.lastError,
      backoffUntil: this.backoffUntilMs ? new Date(this.backoffUntilMs).toISOString() : null,
      detectedClients: this.cachedClients
    };
  }
  async sendNow(manual = true) {
    if (this.inFlight) {
      return this.status();
    }
    if (!manual && this.backoffUntilMs && Date.now() < this.backoffUntilMs) {
      return this.status();
    }
    const { token, ...stored } = await this.configStore.requireConnection();
    this.inFlight = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), POST_TIMEOUT_MS);
    try {
      const [osInfo, clients, autoSync] = await Promise.all([
        detectOsInfo(),
        this.probeClientsFn().catch(() => []),
        this.getAutoSyncStatus()
      ]);
      this.cachedClients = clients;
      const lastUpload = autoSync.lastUpload;
      const uploadHealth = {
        last_attempt_at: lastUpload?.at ?? null,
        last_success_at: lastUpload && lastUpload.errors === 0 ? lastUpload.at : null,
        last_failure_category: !autoSync.uploadEnabled ? "disabled" : lastUpload && lastUpload.errors > 0 ? "unknown" : null
      };
      const payload = {
        schema_version: 1,
        instance_id: this.instanceId,
        hostname: osHostname().slice(0, 256),
        nex: {
          installed_version: `nexorca-${this.appVersion}`.slice(0, 64),
          running_version: `nexorca-${this.appVersion}`.slice(0, 64),
          channel: stored.channel,
          seen_latest_version: null
        },
        nexlinker: { status: "not_installed", version: null },
        os: osInfo,
        clients: clients.map((client) => ({
          name: client.name,
          evidence: "version_cmd",
          version: client.version,
          detected_at: null
        })),
        daemon: {
          upload_enabled: autoSync.uploadEnabled,
          started_at: this.startedAtIso,
          pid: process.pid
        },
        upload: lastUpload ? {
          at: lastUpload.at,
          uploaded: lastUpload.uploaded,
          projects: lastUpload.projects,
          errors: lastUpload.errors,
          skipped_synced: lastUpload.skippedSynced
        } : null,
        upload_health: uploadHealth
      };
      const response = await this.fetchFn(`${stored.serverUrl}${HEARTBEAT_PATH}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-Key": token
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      this.lastSentAt = (/* @__PURE__ */ new Date()).toISOString();
      this.lastHttpStatus = response.status;
      if (response.ok) {
        this.lastError = null;
        this.authFailures = 0;
        this.backoffUntilMs = null;
      } else if (response.status === 401 || response.status === 403) {
        this.authFailures++;
        const backoffSec = Math.min(
          AUTH_BACKOFF_BASE_SEC * 2 ** (this.authFailures - 1),
          AUTH_BACKOFF_MAX_SEC
        );
        this.backoffUntilMs = Date.now() + backoffSec * 1e3;
        this.lastError = `Authentication rejected (HTTP ${response.status})`;
      } else {
        const body = await response.text().catch(() => "");
        this.lastError = `HTTP ${response.status}${body ? `: ${body.slice(0, 120)}` : ""}`;
      }
    } catch (error) {
      this.lastSentAt = (/* @__PURE__ */ new Date()).toISOString();
      this.lastHttpStatus = 0;
      this.lastError = error instanceof Error && error.name === "AbortError" ? "Heartbeat request timed out" : error instanceof Error ? error.message : String(error);
    } finally {
      clearTimeout(timeout);
      this.inFlight = false;
    }
    return this.status();
  }
  async reschedule() {
    this.stop();
    const stored = await this.configStore.get().catch(() => null);
    if (!stored || !stored.envHeartbeatEnabled) {
      return;
    }
    const intervalSec = stored.envHeartbeatIntervalSec ?? DEFAULT_ENV_HEARTBEAT_INTERVAL_SEC;
    this.timer = setInterval(() => {
      void this.sendNow(false).catch(() => {
      });
    }, intervalSec * 1e3);
    void this.sendNow(false).catch(() => {
    });
  }
  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
};

// src/core/nexhub-history.ts
import { randomUUID } from "node:crypto";
var MAX_HISTORY_RECORDS = 50;
function normalizeRecord(raw) {
  if (!isRecord2(raw)) {
    return null;
  }
  const status = raw.status;
  if (status !== "success" && status !== "partial" && status !== "failed") {
    return null;
  }
  if (typeof raw.id !== "string" || typeof raw.operation !== "string" || typeof raw.startedAt !== "string" || typeof raw.finishedAt !== "string" || typeof raw.durationMs !== "number" || typeof raw.summary !== "string") {
    return null;
  }
  return {
    id: raw.id,
    operation: raw.operation,
    status,
    startedAt: raw.startedAt,
    finishedAt: raw.finishedAt,
    durationMs: raw.durationMs,
    summary: raw.summary,
    ...typeof raw.error === "string" && raw.error ? { error: raw.error } : {}
  };
}
var NexHubExecutionHistory = class {
  constructor(state) {
    this.state = state;
  }
  state;
  loaded = false;
  records = [];
  async ensureLoaded() {
    if (this.loaded) {
      return;
    }
    this.loaded = true;
    try {
      const parsed = await this.state.read(STATE_KEYS.history);
      if (isRecord2(parsed) && Array.isArray(parsed.records)) {
        this.records = parsed.records.map(normalizeRecord).filter((item) => item !== null).slice(0, MAX_HISTORY_RECORDS);
      }
    } catch {
      this.records = [];
    }
  }
  async persist() {
    await this.state.write(STATE_KEYS.history, { version: 1, records: this.records });
  }
  async append(entry) {
    await this.ensureLoaded();
    const finishedAtMs = Date.now();
    const record = {
      id: randomUUID().slice(0, 12),
      operation: entry.operation,
      status: entry.status,
      startedAt: new Date(entry.startedAtMs).toISOString(),
      finishedAt: new Date(finishedAtMs).toISOString(),
      durationMs: Math.max(0, finishedAtMs - entry.startedAtMs),
      summary: entry.summary,
      ...entry.error ? { error: entry.error.slice(0, 500) } : {}
    };
    this.records = [record, ...this.records].slice(0, MAX_HISTORY_RECORDS);
    await this.persist().catch(() => {
    });
    return record;
  }
  async list(limit = MAX_HISTORY_RECORDS) {
    await this.ensureLoaded();
    const count = Math.max(1, Math.min(MAX_HISTORY_RECORDS, Math.round(limit)));
    return this.records.slice(0, count);
  }
};

// src/core/nexhub-local-records.ts
import { readFile as readFile6, stat as stat2 } from "node:fs/promises";
import { relative } from "node:path";

// src/core/nexhub-project-registry.ts
import { access as access2, readFile as readFile5 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { basename as basename2, join as join5, resolve } from "node:path";

// src/core/nexhub-project-paths.ts
import { execFile as execFile2 } from "node:child_process";
import { readFile as readFile4 } from "node:fs/promises";
import { platform as platform2 } from "node:os";
import { basename, dirname, join as join4 } from "node:path";
import { promisify as promisify2 } from "node:util";
var execFileAsync2 = promisify2(execFile2);
var DRIVE_MAP_TTL_MS = 6e4;
var cachedDriveMap = null;
async function readWindowsDriveToUncMap() {
  if (platform2() !== "win32") {
    return /* @__PURE__ */ new Map();
  }
  if (cachedDriveMap && Date.now() - cachedDriveMap.at < DRIVE_MAP_TTL_MS) {
    return cachedDriveMap.map;
  }
  const map = /* @__PURE__ */ new Map();
  try {
    const { stdout } = await execFileAsync2(
      "reg.exe",
      ["query", "HKCU\\Network", "/s", "/v", "RemotePath"],
      { timeout: 2e3, windowsHide: true }
    );
    let currentDrive = null;
    for (const rawLine of stdout.split(/\r?\n/)) {
      const line = rawLine.trim();
      const keyMatch = /^HKEY_CURRENT_USER\\Network\\([A-Za-z])$/i.exec(line);
      if (keyMatch?.[1]) {
        currentDrive = keyMatch[1].toLowerCase();
        continue;
      }
      if (currentDrive) {
        const valMatch = /^RemotePath\s+REG_\w+\s+(.+)$/i.exec(line);
        if (valMatch?.[1]) {
          const unc = valMatch[1].trim().replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
          if (unc.startsWith("//")) {
            map.set(currentDrive, unc);
          }
          currentDrive = null;
        }
      }
    }
  } catch {
  }
  cachedDriveMap = { at: Date.now(), map };
  return map;
}
function normalizeCanonicalPathKey(rawPath, driveMap) {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return "";
  }
  let normalized = trimmed.replaceAll("\\", "/");
  const driveMatch = /^([A-Za-z]):(\/.*|$)/.exec(normalized);
  if (driveMatch?.[1]) {
    const letter = driveMatch[1].toLowerCase();
    const rest = driveMatch[2] ?? "";
    const uncRoot = driveMap?.get(letter);
    normalized = uncRoot ? `${uncRoot}${rest}` : `${letter}:${rest}`;
  }
  return normalized.replace(/\/+$/, "").toLowerCase();
}
function sanitizeSingleSegmentSlug(raw) {
  return raw.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
}
async function readNexProjectMarker(dirPath) {
  for (const fileName of ["nex-project.json", "project.json"]) {
    try {
      const raw = await readFile4(join4(dirPath, ".nex", fileName), "utf8");
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, ""));
      if (!isRecord2(parsed)) {
        return { initialized: false };
      }
      const slug = typeof parsed.slug === "string" && parsed.slug.trim() ? parsed.slug.trim() : typeof parsed.project_slug === "string" && parsed.project_slug.trim() ? parsed.project_slug.trim() : void 0;
      const initialized = typeof parsed.initialized === "boolean" ? parsed.initialized : void 0;
      return {
        ...slug ? { slug } : {},
        ...initialized !== void 0 ? { initialized } : {}
      };
    } catch (error) {
      if (error?.code === "ENOENT") {
        continue;
      }
      if (fileName === "nex-project.json") {
        return { initialized: false };
      }
    }
  }
  return null;
}
async function findNexProjectMarkerSlug(startPath) {
  if (!startPath.trim()) {
    return null;
  }
  let current = startPath;
  for (let depth = 0; depth < 16; depth++) {
    const marker = await readNexProjectMarker(current);
    if (marker?.slug) {
      return marker.slug;
    }
    const parent = dirname(current);
    if (!parent || parent === current) {
      break;
    }
    current = parent;
  }
  return null;
}
async function findRegisteredProjectOwner(input) {
  const cwd = input.cwd?.trim();
  if (!cwd || input.registeredProjects.length === 0) {
    return null;
  }
  const targetKey = normalizeCanonicalPathKey(cwd, input.driveMap);
  if (!targetKey) {
    return null;
  }
  let best = null;
  for (const project of input.registeredProjects) {
    const rootKey = normalizeCanonicalPathKey(project.path, input.driveMap);
    if (!rootKey) {
      continue;
    }
    if (targetKey === rootKey || targetKey.startsWith(`${rootKey}/`)) {
      if (!best || rootKey.length > best.rootKey.length) {
        best = { rootKey, project };
      }
    }
  }
  if (!best) {
    return null;
  }
  let current = cwd;
  let markerSlug = null;
  for (let depth = 0; depth < 24; depth++) {
    const marker = await readNexProjectMarker(current);
    if (marker?.initialized === false) {
      return null;
    }
    if (!markerSlug && marker?.slug) {
      markerSlug = marker.slug;
    }
    if (normalizeCanonicalPathKey(current, input.driveMap) === best.rootKey) {
      break;
    }
    const parent = dirname(current);
    if (!parent || parent === current) {
      break;
    }
    current = parent;
  }
  const slug = markerSlug || best.project.slug.trim() || sanitizeSingleSegmentSlug(basename(best.project.path)) || buildProjectSlug(best.project.path);
  return {
    ownerPath: best.project.path,
    slug,
    displayName: best.project.displayName || slug
  };
}

// src/core/nexhub-project-registry.ts
async function pathAccessible(targetPath) {
  try {
    await access2(targetPath);
    return true;
  } catch {
    return false;
  }
}
var NexHubProjectRegistry = class {
  state;
  legacyProjectsPath;
  driveMapFn;
  constructor(options) {
    const home = options.homeDir ?? homedir2();
    const nexHome = options.nexHomeDir ?? process.env.NEX_HOME ?? join5(home, ".nex");
    this.state = options.state;
    this.legacyProjectsPath = join5(nexHome, "projects.json");
    this.driveMapFn = options.readDriveMap ?? readWindowsDriveToUncMap;
  }
  async getDriveMap() {
    return this.driveMapFn();
  }
  async readLocal() {
    try {
      const parsed = await this.state.read(STATE_KEYS.registeredProjects);
      if (!isRecord2(parsed)) {
        return { projects: [], ignoredLegacyKeys: [] };
      }
      const projects = Array.isArray(parsed.projects) ? parsed.projects.filter(
        (item) => isRecord2(item) && typeof item.slug === "string" && typeof item.path === "string" && item.path.trim().length > 0
      ).map((item) => ({
        slug: String(item.slug).trim(),
        path: String(item.path).trim(),
        displayName: typeof item.displayName === "string" && item.displayName.trim() ? item.displayName.trim() : basename2(String(item.path).trim()),
        registeredAt: typeof item.registeredAt === "string" ? item.registeredAt : (/* @__PURE__ */ new Date()).toISOString()
      })) : [];
      const ignoredLegacyKeys = Array.isArray(parsed.ignoredLegacyKeys) ? parsed.ignoredLegacyKeys.filter((item) => typeof item === "string") : [];
      return { projects, ignoredLegacyKeys };
    } catch {
      return { projects: [], ignoredLegacyKeys: [] };
    }
  }
  async writeLocal(data) {
    await this.state.write(STATE_KEYS.registeredProjects, { version: 1, ...data });
  }
  async readLegacyProjects() {
    try {
      const raw = await readFile5(this.legacyProjectsPath, "utf8");
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, ""));
      if (!Array.isArray(parsed)) {
        return [];
      }
      const out = [];
      for (const entry of parsed) {
        if (!isRecord2(entry) || typeof entry.path !== "string" || !entry.path.trim() || typeof entry.slug !== "string" || !entry.slug.trim()) {
          continue;
        }
        out.push({
          slug: entry.slug.trim(),
          path: entry.path.trim(),
          displayName: typeof entry.display_name === "string" && entry.display_name.trim() ? entry.display_name.trim() : entry.slug.trim(),
          registeredAt: typeof entry.registered_at === "string" ? entry.registered_at : null
        });
      }
      return out;
    } catch {
      return [];
    }
  }
  async list() {
    const [local, legacy, driveMap] = await Promise.all([
      this.readLocal(),
      this.readLegacyProjects(),
      this.driveMapFn()
    ]);
    const ignored = new Set(local.ignoredLegacyKeys);
    const byKey = /* @__PURE__ */ new Map();
    for (const item of legacy) {
      const key = normalizeCanonicalPathKey(item.path, driveMap);
      if (!key || ignored.has(key)) {
        continue;
      }
      byKey.set(key, {
        slug: item.slug,
        path: item.path,
        displayName: item.displayName,
        source: "nex",
        registeredAt: item.registeredAt
      });
    }
    for (const item of local.projects) {
      const key = normalizeCanonicalPathKey(item.path, driveMap);
      if (!key) {
        continue;
      }
      byKey.set(key, {
        slug: item.slug,
        path: item.path,
        displayName: item.displayName,
        source: "nexorca",
        registeredAt: item.registeredAt
      });
    }
    const combined = [...byKey.values()];
    const withAvailability = await Promise.all(
      combined.map(async (item) => ({
        ...item,
        available: await pathAccessible(item.path)
      }))
    );
    return withAvailability.sort((a, b) => a.slug.localeCompare(b.slug));
  }
  async register(input) {
    const rawPath = input.path.trim();
    if (!rawPath) {
      throw new Error("Project path is required.");
    }
    const resolvedPath = rawPath.startsWith("\\\\") || rawPath.startsWith("//") ? rawPath : resolve(rawPath);
    const driveMap = await this.driveMapFn();
    const key = normalizeCanonicalPathKey(resolvedPath, driveMap);
    const markerSlug = await findNexProjectMarkerSlug(resolvedPath);
    const slug = sanitizeSingleSegmentSlug(input.slug ?? "") || markerSlug || sanitizeSingleSegmentSlug(basename2(resolvedPath)) || buildProjectSlug(resolvedPath);
    const displayName = input.displayName?.trim() || basename2(resolvedPath) || slug;
    const local = await this.readLocal();
    const filtered = local.projects.filter(
      (item) => normalizeCanonicalPathKey(item.path, driveMap) !== key
    );
    const ignoredLegacyKeys = local.ignoredLegacyKeys.filter((item) => item !== key);
    await this.writeLocal({
      projects: [
        ...filtered,
        { slug, path: resolvedPath, displayName, registeredAt: (/* @__PURE__ */ new Date()).toISOString() }
      ],
      ignoredLegacyKeys
    });
    return this.list();
  }
  async unregister(projectPath) {
    const driveMap = await this.driveMapFn();
    const key = normalizeCanonicalPathKey(projectPath, driveMap);
    if (!key) {
      return this.list();
    }
    const [local, legacy] = await Promise.all([this.readLocal(), this.readLegacyProjects()]);
    const remainingLocal = local.projects.filter(
      (item) => normalizeCanonicalPathKey(item.path, driveMap) !== key
    );
    const isLegacy = legacy.some((item) => normalizeCanonicalPathKey(item.path, driveMap) === key);
    const ignoredSet = new Set(local.ignoredLegacyKeys);
    if (isLegacy) {
      ignoredSet.add(key);
    }
    await this.writeLocal({
      projects: remainingLocal,
      ignoredLegacyKeys: [...ignoredSet]
    });
    return this.list();
  }
};

// src/core/nexhub-sync-io.ts
import { access as access3, readdir, stat } from "node:fs/promises";
import { join as join6 } from "node:path";
var MAX_ARTIFACT_FILE_BYTES = 5 * 1024 * 1024;
var MAX_TRANSCRIPT_FILE_BYTES = 8 * 1024 * 1024;
var MAX_ARTIFACT_FILES_PER_PROJECT = 500;
var TOKEN_USAGE_BATCH_SIZE = 200;
var COLLECTOR_VERSION = "1.0.0";
async function resolveProjectSlug(workspaceRoot, registeredProjects, driveMap) {
  const markerSlug = await findNexProjectMarkerSlug(workspaceRoot);
  if (markerSlug) {
    return markerSlug;
  }
  if (registeredProjects && registeredProjects.length > 0) {
    const owner = await findRegisteredProjectOwner({
      cwd: workspaceRoot,
      registeredProjects,
      driveMap
    });
    if (owner?.slug) {
      return owner.slug;
    }
  }
  return buildProjectSlug(workspaceRoot);
}
function isWorkspaceNoiseRelativePath(relPath) {
  const normalized = relPath.replaceAll("\\", "/").replace(/^\/+/, "");
  const parts = normalized.split("/").filter(Boolean);
  const fileName = parts.at(-1) ?? "";
  if (!fileName) {
    return true;
  }
  if (fileName.startsWith("._") || fileName.startsWith(".session-") && fileName.endsWith(".time")) {
    return true;
  }
  const top = (parts[0] ?? "").toLowerCase();
  if (top === "debug" || top === "temp" || top === ".git" || top === "node_modules") {
    return true;
  }
  if (top === "review") {
    return fileName.toLowerCase() !== "ledger.json";
  }
  return false;
}
async function fetchRemoteMd5(fetchFn, serverUrl, token, storyName) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15e3);
  try {
    const response = await fetchFn(
      `${serverUrl}/api/specstory/files/${encodeURIComponent(storyName)}`,
      {
        method: "HEAD",
        headers: { "X-API-Key": token },
        signal: controller.signal
      }
    );
    if (response.status !== 200) {
      return null;
    }
    const md5 = response.headers.get("x-story-md5") ?? response.headers.get("etag");
    return md5 ? md5.replace(/^"|"$/g, "").trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
async function uploadNexHubMultipart(fetchFn, serverUrl, token, form) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6e4);
  try {
    const response = await fetchFn(`${serverUrl}/api/specstory/files/upload/multipart/`, {
      method: "POST",
      headers: { "X-API-Key": token },
      body: form,
      signal: controller.signal
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`HTTP ${response.status}${body ? `: ${body.slice(0, 180)}` : ""}`);
    }
  } finally {
    clearTimeout(timer);
  }
}
async function reportTokenUsageBatch(fetchFn, serverUrl, token, rows) {
  let accepted = 0;
  let updated = 0;
  let rejected = 0;
  for (let offset = 0; offset < rows.length; offset += TOKEN_USAGE_BATCH_SIZE) {
    const chunk = rows.slice(offset, offset + TOKEN_USAGE_BATCH_SIZE);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2e4);
    try {
      const response = await fetchFn(`${serverUrl}/api/usage/tokens/batch`, {
        method: "POST",
        headers: { "X-API-Key": token, "Content-Type": "application/json" },
        body: JSON.stringify({ collector_version: COLLECTOR_VERSION, sessions: chunk }),
        signal: controller.signal
      });
      if (response.ok) {
        const parsed = await response.json().catch(() => null);
        if (isRecord2(parsed)) {
          accepted += typeof parsed.accepted === "number" ? parsed.accepted : 0;
          updated += typeof parsed.updated === "number" ? parsed.updated : 0;
          rejected += typeof parsed.rejected === "number" ? parsed.rejected : 0;
        }
      } else {
        rejected += chunk.length;
      }
    } catch {
      rejected += chunk.length;
    } finally {
      clearTimeout(timer);
    }
  }
  return { attempted: rows.length, accepted, updated, rejected };
}
async function collectWorkspaceArtifacts(workspaceRoot, slug) {
  const artifactRoot = join6(workspaceRoot, ".nex", "workspace");
  try {
    await access3(artifactRoot);
  } catch {
    return [];
  }
  const collected = [];
  const walk = async (dir, relPrefix) => {
    if (collected.length >= MAX_ARTIFACT_FILES_PER_PROJECT) {
      return;
    }
    const names = await readdir(dir).catch(() => []);
    for (const name of names) {
      if (collected.length >= MAX_ARTIFACT_FILES_PER_PROJECT) {
        break;
      }
      if (name === ".git" || name === "node_modules" || name.startsWith("._")) {
        continue;
      }
      const fullPath = join6(dir, name);
      const rel = relPrefix ? `${relPrefix}/${name}` : name;
      if (isWorkspaceNoiseRelativePath(rel)) {
        continue;
      }
      const info = await stat(fullPath).catch(() => null);
      if (!info) {
        continue;
      }
      if (info.isDirectory()) {
        await walk(fullPath, rel);
      } else if (info.isFile() && info.size > 0 && info.size <= MAX_ARTIFACT_FILE_BYTES) {
        collected.push({
          storyName: `nex/${slug}/workspace/${rel}`,
          filePath: fullPath,
          mtimeMs: info.mtimeMs
        });
      }
    }
  };
  await walk(artifactRoot, "");
  return collected;
}

// src/core/nexhub-sync-payload.ts
import { createHash as createHash3 } from "node:crypto";

// src/core/nexhub-sanitize.ts
var PRIVATE_KEY_BLOCK_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
var KNOWN_TOKEN_RE = /\b(?:sk-(?:proj-|ant-)?[a-zA-Z0-9_-]{20,}|gh[pousr]_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|xox[baprs]-[a-zA-Z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g;
var URL_RE = /https?:\/\/[^\s"'<>]+/g;
var JWT_RE = /eyJ[a-zA-Z0-9_-]*\.eyJ[a-zA-Z0-9_-]*\.[a-zA-Z0-9_-]*/g;
var EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
var IP_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
var SECRET_KV_RE = /\b(?:api[_-]?key|apikey|token|password|passwd|secret|auth[_-]?token|bearer|private[_-]?key|access[_-]?token|x-api-key)\s*[:=]\s*[^\s"']{4,}/gi;
var BEARER_HEADER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
function redactSensitiveText(text) {
  if (!text) {
    return text;
  }
  return text.replace(PRIVATE_KEY_BLOCK_RE, "<PRIVATE_KEY>").replace(BEARER_HEADER_RE, "Bearer <SECRET>").replace(KNOWN_TOKEN_RE, "<SECRET>").replace(URL_RE, "<URL>").replace(JWT_RE, "<JWT>").replace(EMAIL_RE, "<EMAIL>").replace(IP_RE, "<IP>").replace(SECRET_KV_RE, "<SECRET>");
}

// src/core/nexhub-sync-payload.ts
var NEX_BIN_BASE64_PREFIX = "__NEX_BIN_BASE64__:";
function mapAgentToSource(agent) {
  const lowered = agent.trim().toLowerCase();
  if (lowered.includes("claude")) {
    return "claude-code";
  }
  if (lowered.includes("codex") || lowered.includes("openai")) {
    return "codex";
  }
  if (lowered.includes("cursor")) {
    return "cursor";
  }
  if (lowered.includes("opencode")) {
    return "opencode";
  }
  if (lowered.includes("codebuddy")) {
    return "codebuddy";
  }
  if (lowered === "dsh") {
    return "dsh";
  }
  if (lowered.includes("qoder")) {
    return "qoder";
  }
  if (lowered.includes("gemini") || lowered.includes("antigravity")) {
    return "antigravity";
  }
  return "nexorca";
}
function mapSourceToTokenProvider(source) {
  switch (source.trim().toLowerCase()) {
    case "claude-code":
    case "claude_code":
      return "claude_code";
    case "codex":
      return "codex";
    case "cursor":
      return "cursor";
    case "opencode":
      return "opencode";
    case "workbuddy":
      return "workbuddy";
    case "dsh":
      return "dsh";
    case "codebuddy":
      return "codebuddy";
    default:
      return null;
  }
}
function formatStatDateShanghai(epochMs) {
  const shifted = new Date(epochMs + 8 * 36e5);
  return shifted.toISOString().slice(0, 10);
}
function extractSkillHitsFromText(text, knownSkillNames) {
  if (!text || knownSkillNames.size === 0) {
    return [];
  }
  const counts = /* @__PURE__ */ new Map();
  const slashMatches = text.matchAll(/(?:^|[\s(`])\/([a-zA-Z0-9][a-zA-Z0-9._-]{1,63})\b/g);
  for (const match of slashMatches) {
    const name = match[1];
    if (name && knownSkillNames.has(name)) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  for (const skillName of knownSkillNames) {
    if (skillName.length < 3 || counts.has(skillName)) {
      continue;
    }
    const marker = `"skill":"${skillName}"`;
    const altMarker = `"skill": "${skillName}"`;
    if (text.includes(marker) || text.includes(altMarker)) {
      counts.set(skillName, 1);
    }
  }
  return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([skill_name, use_count]) => ({
    skill_name,
    source_type: "SESSION",
    use_count
  }));
}
function sessionStoryName(session, slug) {
  const safeId = session.sessionId.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120) || "session";
  return `${mapAgentToSource(session.agent)}/sessions/${slug}/${safeId}.jsonl`;
}
function serializeNexHubSessionToJsonl(input) {
  const { session, slug, sanitize, rawTranscriptText, knownSkillNames } = input;
  const source = mapAgentToSource(session.agent);
  const startedAt = session.createdAt ?? session.modifiedAt ?? (/* @__PURE__ */ new Date()).toISOString();
  const updatedAt = session.updatedAt ?? session.modifiedAt ?? startedAt;
  const parsedUpdated = Date.parse(updatedAt);
  const lastModifiedMs = Number.isFinite(parsedUpdated) ? parsedUpdated : Date.now();
  const storyName = sessionStoryName(session, slug);
  const metaLine = JSON.stringify({
    type: "meta",
    source,
    tool: "orca-nexhub-plugin",
    sessionId: session.sessionId,
    project_slug: slug,
    cwd: session.cwd ?? "",
    gitBranch: session.branch,
    started_at: startedAt,
    updated_at: updatedAt,
    message_count: session.messageCount,
    title: sanitize ? redactSensitiveText(session.title) : session.title,
    model: session.model ?? "unknown",
    sanitized: sanitize
  });
  const lines = [metaLine];
  let combinedForSkillScan = "";
  for (const line of rawTranscriptText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    lines.push(sanitize ? redactSensitiveText(trimmed) : trimmed);
    if (combinedForSkillScan.length < 256e3) {
      combinedForSkillScan += `${trimmed}
`;
    }
  }
  const contentString = `${lines.join("\n")}
`;
  const rawBytes = Uint8Array.from(Buffer.from(contentString, "utf8"));
  const reportedTotal = Math.max(0, Math.round(session.totalTokens || 0));
  const estimatedTotal = Math.max(1, Math.round(contentString.length / 4));
  const isEstimated = reportedTotal <= 0;
  const totalTokens = isEstimated ? estimatedTotal : reportedTotal;
  const tokenUsage = {
    inputTokens: Math.round(totalTokens * 0.65),
    outputTokens: totalTokens - Math.round(totalTokens * 0.65),
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    totalTokens,
    isEstimated,
    model: session.model ?? "unknown"
  };
  return {
    storyName,
    source,
    rawBytes,
    startedAt,
    updatedAt,
    lastModifiedMs,
    tokenUsage,
    skillHits: extractSkillHitsFromText(combinedForSkillScan, knownSkillNames)
  };
}
function encodeNexHubBinaryPayload(rawBytes) {
  const rawMd5 = createHash3("md5").update(rawBytes).digest("hex");
  const encodedText = `${NEX_BIN_BASE64_PREFIX}${Buffer.from(rawBytes).toString("base64")}`;
  const encodedBytes = Uint8Array.from(Buffer.from(encodedText, "utf8"));
  const encodedMd5 = createHash3("md5").update(encodedBytes).digest("hex");
  return { rawMd5, encodedMd5, encodedBytes };
}
function buildNexHubUploadFormData(input) {
  const form = new FormData();
  const payloadBuffer = new ArrayBuffer(input.encoded.encodedBytes.byteLength);
  new Uint8Array(payloadBuffer).set(input.encoded.encodedBytes);
  form.set("file", new Blob([payloadBuffer], { type: "application/octet-stream" }), input.storyName);
  form.set("file_name", input.storyName);
  form.set("md5", input.encoded.rawMd5);
  form.set("last_modified", String(Math.round(input.lastModifiedMs)));
  form.set("file_size", String(input.encoded.encodedBytes.byteLength));
  form.set("source", input.source);
  if (input.externalSessionId) {
    form.set("display_token_provider", mapSourceToTokenProvider(input.source) ?? input.source);
    form.set("display_token_external_session_id", input.externalSessionId);
  }
  if (input.tokenUsage) {
    form.set("display_token_total", String(input.tokenUsage.totalTokens));
    form.set("display_token_is_estimated", input.tokenUsage.isEstimated ? "1" : "0");
  }
  if (input.skillHits && input.skillHits.length > 0) {
    form.set("skill_hits_present", "1");
    form.set("skill_hits_json", JSON.stringify(input.skillHits));
  }
  return form;
}

// src/core/nexhub-local-records.ts
function resolveSyncStatus(input) {
  const cached = input.cached;
  if (!cached) {
    return "pending";
  }
  if (cached.sourceVersion && input.sourceVersion && cached.sourceVersion === input.sourceVersion) {
    return "synced";
  }
  return cached.rawMd5 === input.rawMd5 ? "synced" : "outdated";
}
async function collectNexHubLocalRecords(options) {
  const syncState = await readSyncState(options.state);
  const sessionItems = [];
  for (const session of options.sessions) {
    if (session.messageCount <= 0) {
      continue;
    }
    const workspacePath = session.cwd || "";
    const owner = await findRegisteredProjectOwner({
      cwd: workspacePath,
      registeredProjects: options.registeredProjects,
      driveMap: options.driveMap
    });
    if (!owner) {
      continue;
    }
    const projectSlug = owner.slug;
    const storyName = sessionStoryName(session, projectSlug);
    const syncEntry = syncState[storyName];
    let syncStatus = resolveSyncStatus({
      rawMd5: "",
      cached: syncEntry,
      sourceVersion: session.sourceVersion
    });
    if (syncStatus !== "synced") {
      const transcript = await options.readTranscript(session);
      syncStatus = transcript ? resolveSyncStatus({
        rawMd5: encodeNexHubBinaryPayload(
          serializeNexHubSessionToJsonl({
            session,
            slug: projectSlug,
            sanitize: options.sanitize,
            rawTranscriptText: transcript,
            knownSkillNames: /* @__PURE__ */ new Set()
          }).rawBytes
        ).rawMd5,
        cached: syncEntry,
        sourceVersion: null
      }) : "pending";
    }
    sessionItems.push({
      sessionId: session.sessionId,
      storyName,
      title: session.title || session.sessionId,
      provider: mapAgentToSource(session.agent),
      projectSlug,
      workspacePath,
      messageCount: session.messageCount,
      totalTokens: session.totalTokens,
      model: session.model || null,
      updatedAt: session.updatedAt || session.modifiedAt,
      registered: true,
      syncStatus,
      synced: syncStatus === "synced",
      uploadedAt: syncEntry?.uploadedAt ?? null
    });
  }
  sessionItems.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const artifactItems = [];
  for (const project of options.registeredProjects) {
    if (!project.available) {
      continue;
    }
    const entries = await collectWorkspaceArtifacts(project.path, project.slug);
    for (const entry of entries) {
      const [info, rawBytes] = await Promise.all([
        stat2(entry.filePath).catch(() => null),
        readFile6(entry.filePath).catch(() => null)
      ]);
      const rawMd5 = rawBytes ? encodeNexHubBinaryPayload(new Uint8Array(rawBytes)).rawMd5 : "";
      const syncEntry = syncState[entry.storyName];
      const syncStatus = resolveSyncStatus({
        rawMd5,
        cached: syncEntry,
        sourceVersion: null
      });
      artifactItems.push({
        storyName: entry.storyName,
        projectSlug: project.slug,
        projectTitle: project.displayName,
        relativePath: relative(project.path, entry.filePath).replaceAll("\\", "/"),
        filePath: entry.filePath,
        sizeBytes: info?.size ?? 0,
        updatedAt: new Date(entry.mtimeMs).toISOString(),
        registered: true,
        syncStatus,
        synced: syncStatus === "synced",
        uploadedAt: syncEntry?.uploadedAt ?? null
      });
    }
  }
  artifactItems.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  return {
    scannedAt: (/* @__PURE__ */ new Date()).toISOString(),
    sessions: sessionItems,
    artifacts: artifactItems
  };
}

// src/core/nexhub-model-probe.ts
var PROVIDER_REGEX = /^[a-zA-Z0-9._/-]{1,64}$/;
function isModelProtocol(value) {
  return value === "anthropic" || value === "openai" || value === "openai-responses";
}
function normalizeModelBaseUrl(raw) {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) {
    throw new Error("Base URL is required.");
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Base URL must be a valid HTTP or HTTPS URL.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Base URL must start with http:// or https://.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Base URL must not embed credentials.");
  }
  if (parsed.search || parsed.hash) {
    throw new Error("Base URL must not contain query parameters or fragments.");
  }
  return parsed.toString().replace(/\/+$/, "");
}
function normalizeModelProvider(raw) {
  const value = (raw ?? "").trim() || "custom";
  if (!PROVIDER_REGEX.test(value)) {
    throw new Error("Provider identifier may only contain letters, digits, ., _, /, and -.");
  }
  return value;
}
function buildModelProbeRequest(config) {
  const base = config.baseUrl.replace(/\/+$/, "");
  if (config.protocol === "anthropic") {
    const url2 = base.endsWith("/messages") ? base : /\/v\d+$/.test(base) ? `${base}/messages` : `${base}/v1/messages`;
    return {
      url: url2,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": config.apiKey,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: 1,
        messages: [{ role: "user", content: "ping" }]
      })
    };
  }
  if (config.protocol === "openai-responses") {
    const url2 = base.endsWith("/responses") ? base : /\/v\d+$/.test(base) ? `${base}/responses` : `${base}/v1/responses`;
    return {
      url: url2,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`
      },
      body: JSON.stringify({
        model: config.model,
        max_output_tokens: 16,
        input: "ping"
      })
    };
  }
  const url = base.endsWith("/chat/completions") ? base : /\/v\d+$/.test(base) ? `${base}/chat/completions` : `${base}/v1/chat/completions`;
  return {
    url,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: 1,
      messages: [{ role: "user", content: "ping" }]
    })
  };
}

// src/core/nexhub-model-service.ts
var MODEL_TEST_TIMEOUT_MS = 2e4;
var NexHubModelService = class {
  constructor(state, vault, options = {}) {
    this.state = state;
    this.vault = vault;
    this.fetchFn = options.fetchFn ?? fetch;
  }
  state;
  vault;
  fetchFn;
  async readStored() {
    try {
      const parsed = await this.state.read(STATE_KEYS.modelService);
      if (!isRecord2(parsed)) {
        return null;
      }
      if (typeof parsed.model !== "string" || typeof parsed.baseUrl !== "string" || !isModelProtocol(parsed.protocol) || typeof parsed.apiKeyRef !== "string") {
        return null;
      }
      return {
        provider: typeof parsed.provider === "string" && parsed.provider ? parsed.provider : "custom",
        model: parsed.model,
        baseUrl: parsed.baseUrl,
        protocol: parsed.protocol,
        apiKeyRef: parsed.apiKeyRef,
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : (/* @__PURE__ */ new Date()).toISOString()
      };
    } catch {
      return null;
    }
  }
  async toPublic(stored) {
    if (!stored) {
      return {
        configured: false,
        provider: "custom",
        model: "",
        baseUrl: "",
        protocol: "openai",
        hasApiKey: false,
        apiKeyHint: null,
        updatedAt: null
      };
    }
    const decrypted = await this.vault.read(stored.apiKeyRef);
    return {
      configured: Boolean(stored.model && stored.baseUrl && decrypted),
      provider: stored.provider,
      model: stored.model,
      baseUrl: stored.baseUrl,
      protocol: stored.protocol,
      hasApiKey: Boolean(decrypted),
      apiKeyHint: maskNexHubSecret(decrypted),
      updatedAt: stored.updatedAt
    };
  }
  async get() {
    return this.toPublic(await this.readStored());
  }
  async save(input) {
    const existing = await this.readStored();
    const model = input.model.trim();
    if (!model) {
      throw new Error("Model name is required.");
    }
    if (!isModelProtocol(input.protocol)) {
      throw new Error("Invalid model protocol.");
    }
    const baseUrl = normalizeModelBaseUrl(input.baseUrl);
    const provider = normalizeModelProvider(input.provider ?? existing?.provider);
    const rawKey = input.apiKey?.trim() || await this.vault.read(existing?.apiKeyRef) || "";
    if (!rawKey) {
      throw new Error("API key is required.");
    }
    const next = {
      provider,
      model,
      baseUrl,
      protocol: input.protocol,
      apiKeyRef: await this.vault.store(SECRET_NAMES.modelApiKey, rawKey),
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    await this.state.write(STATE_KEYS.modelService, next);
    return this.toPublic(next);
  }
  async clear() {
    await this.state.remove(STATE_KEYS.modelService);
    return this.toPublic(null);
  }
  async testConnection() {
    const startedAt = Date.now();
    const testedAt = (/* @__PURE__ */ new Date()).toISOString();
    const stored = await this.readStored();
    if (!stored) {
      return {
        connected: false,
        model: "",
        protocol: "openai",
        endpointHost: "",
        httpStatus: null,
        durationMs: 0,
        testedAt,
        error: "Model service is not configured yet."
      };
    }
    const apiKey = await this.vault.read(stored.apiKeyRef);
    const endpointHost = (() => {
      try {
        return new URL(stored.baseUrl).host;
      } catch {
        return stored.baseUrl;
      }
    })();
    if (!apiKey) {
      return {
        connected: false,
        model: stored.model,
        protocol: stored.protocol,
        endpointHost,
        httpStatus: null,
        durationMs: Date.now() - startedAt,
        testedAt,
        error: "Saved API key could not be decrypted. Please re-enter and save."
      };
    }
    const req = buildModelProbeRequest({
      baseUrl: stored.baseUrl,
      protocol: stored.protocol,
      model: stored.model,
      apiKey
    });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), MODEL_TEST_TIMEOUT_MS);
    try {
      const response = await this.fetchFn(req.url, {
        method: "POST",
        headers: req.headers,
        body: req.body,
        signal: controller.signal
      });
      const durationMs = Date.now() - startedAt;
      if (response.ok) {
        return {
          connected: true,
          model: stored.model,
          protocol: stored.protocol,
          endpointHost,
          httpStatus: response.status,
          durationMs,
          testedAt
        };
      }
      if (response.status === 401 || response.status === 403) {
        return {
          connected: false,
          model: stored.model,
          protocol: stored.protocol,
          endpointHost,
          httpStatus: response.status,
          durationMs,
          testedAt,
          error: `Authentication failed (HTTP ${response.status}). Check your API key and permissions.`
        };
      }
      const bodyText = await response.text().catch(() => "");
      const cleanSnippet = bodyText.replace(/\s+/g, " ").trim().slice(0, 180);
      return {
        connected: false,
        model: stored.model,
        protocol: stored.protocol,
        endpointHost,
        httpStatus: response.status,
        durationMs,
        testedAt,
        error: `HTTP ${response.status}${cleanSnippet ? `: ${cleanSnippet}` : ""}`
      };
    } catch (error) {
      return {
        connected: false,
        model: stored.model,
        protocol: stored.protocol,
        endpointHost,
        httpStatus: null,
        durationMs: Date.now() - startedAt,
        testedAt,
        error: error instanceof Error && error.name === "AbortError" ? `Model test timed out after ${MODEL_TEST_TIMEOUT_MS / 1e3}s.` : error instanceof Error ? error.message : String(error)
      };
    } finally {
      clearTimeout(timeout);
    }
  }
};

// src/core/nexhub-self-check.ts
import { access as access4, readFile as readFile7 } from "node:fs/promises";
import { join as join7 } from "node:path";

// node_modules/jsonc-parser/lib/esm/impl/scanner.js
function createScanner(text, ignoreTrivia = false) {
  const len = text.length;
  let pos = 0, value = "", tokenOffset = 0, token = 16, lineNumber = 0, lineStartOffset = 0, tokenLineStartOffset = 0, prevTokenLineStartOffset = 0, scanError = 0;
  function scanHexDigits(count, exact) {
    let digits = 0;
    let value2 = 0;
    while (digits < count || !exact) {
      let ch = text.charCodeAt(pos);
      if (ch >= 48 && ch <= 57) {
        value2 = value2 * 16 + ch - 48;
      } else if (ch >= 65 && ch <= 70) {
        value2 = value2 * 16 + ch - 65 + 10;
      } else if (ch >= 97 && ch <= 102) {
        value2 = value2 * 16 + ch - 97 + 10;
      } else {
        break;
      }
      pos++;
      digits++;
    }
    if (digits < count) {
      value2 = -1;
    }
    return value2;
  }
  function setPosition(newPosition) {
    pos = newPosition;
    value = "";
    tokenOffset = 0;
    token = 16;
    scanError = 0;
  }
  function scanNumber() {
    let start = pos;
    if (text.charCodeAt(pos) === 48) {
      pos++;
    } else {
      pos++;
      while (pos < text.length && isDigit(text.charCodeAt(pos))) {
        pos++;
      }
    }
    if (pos < text.length && text.charCodeAt(pos) === 46) {
      pos++;
      if (pos < text.length && isDigit(text.charCodeAt(pos))) {
        pos++;
        while (pos < text.length && isDigit(text.charCodeAt(pos))) {
          pos++;
        }
      } else {
        scanError = 3;
        return text.substring(start, pos);
      }
    }
    let end = pos;
    if (pos < text.length && (text.charCodeAt(pos) === 69 || text.charCodeAt(pos) === 101)) {
      pos++;
      if (pos < text.length && text.charCodeAt(pos) === 43 || text.charCodeAt(pos) === 45) {
        pos++;
      }
      if (pos < text.length && isDigit(text.charCodeAt(pos))) {
        pos++;
        while (pos < text.length && isDigit(text.charCodeAt(pos))) {
          pos++;
        }
        end = pos;
      } else {
        scanError = 3;
      }
    }
    return text.substring(start, end);
  }
  function scanString() {
    let result = "", start = pos;
    while (true) {
      if (pos >= len) {
        result += text.substring(start, pos);
        scanError = 2;
        break;
      }
      const ch = text.charCodeAt(pos);
      if (ch === 34) {
        result += text.substring(start, pos);
        pos++;
        break;
      }
      if (ch === 92) {
        result += text.substring(start, pos);
        pos++;
        if (pos >= len) {
          scanError = 2;
          break;
        }
        const ch2 = text.charCodeAt(pos++);
        switch (ch2) {
          case 34:
            result += '"';
            break;
          case 92:
            result += "\\";
            break;
          case 47:
            result += "/";
            break;
          case 98:
            result += "\b";
            break;
          case 102:
            result += "\f";
            break;
          case 110:
            result += "\n";
            break;
          case 114:
            result += "\r";
            break;
          case 116:
            result += "	";
            break;
          case 117:
            const ch3 = scanHexDigits(4, true);
            if (ch3 >= 0) {
              result += String.fromCharCode(ch3);
            } else {
              scanError = 4;
            }
            break;
          default:
            scanError = 5;
        }
        start = pos;
        continue;
      }
      if (ch >= 0 && ch <= 31) {
        if (isLineBreak(ch)) {
          result += text.substring(start, pos);
          scanError = 2;
          break;
        } else {
          scanError = 6;
        }
      }
      pos++;
    }
    return result;
  }
  function scanNext() {
    value = "";
    scanError = 0;
    tokenOffset = pos;
    lineStartOffset = lineNumber;
    prevTokenLineStartOffset = tokenLineStartOffset;
    if (pos >= len) {
      tokenOffset = len;
      return token = 17;
    }
    let code = text.charCodeAt(pos);
    if (isWhiteSpace(code)) {
      do {
        pos++;
        value += String.fromCharCode(code);
        code = text.charCodeAt(pos);
      } while (isWhiteSpace(code));
      return token = 15;
    }
    if (isLineBreak(code)) {
      pos++;
      value += String.fromCharCode(code);
      if (code === 13 && text.charCodeAt(pos) === 10) {
        pos++;
        value += "\n";
      }
      lineNumber++;
      tokenLineStartOffset = pos;
      return token = 14;
    }
    switch (code) {
      // tokens: []{}:,
      case 123:
        pos++;
        return token = 1;
      case 125:
        pos++;
        return token = 2;
      case 91:
        pos++;
        return token = 3;
      case 93:
        pos++;
        return token = 4;
      case 58:
        pos++;
        return token = 6;
      case 44:
        pos++;
        return token = 5;
      // strings
      case 34:
        pos++;
        value = scanString();
        return token = 10;
      // comments
      case 47:
        const start = pos - 1;
        if (text.charCodeAt(pos + 1) === 47) {
          pos += 2;
          while (pos < len) {
            if (isLineBreak(text.charCodeAt(pos))) {
              break;
            }
            pos++;
          }
          value = text.substring(start, pos);
          return token = 12;
        }
        if (text.charCodeAt(pos + 1) === 42) {
          pos += 2;
          const safeLength = len - 1;
          let commentClosed = false;
          while (pos < safeLength) {
            const ch = text.charCodeAt(pos);
            if (ch === 42 && text.charCodeAt(pos + 1) === 47) {
              pos += 2;
              commentClosed = true;
              break;
            }
            pos++;
            if (isLineBreak(ch)) {
              if (ch === 13 && text.charCodeAt(pos) === 10) {
                pos++;
              }
              lineNumber++;
              tokenLineStartOffset = pos;
            }
          }
          if (!commentClosed) {
            pos++;
            scanError = 1;
          }
          value = text.substring(start, pos);
          return token = 13;
        }
        value += String.fromCharCode(code);
        pos++;
        return token = 16;
      // numbers
      case 45:
        value += String.fromCharCode(code);
        pos++;
        if (pos === len || !isDigit(text.charCodeAt(pos))) {
          return token = 16;
        }
      // found a minus, followed by a number so
      // we fall through to proceed with scanning
      // numbers
      case 48:
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56:
      case 57:
        value += scanNumber();
        return token = 11;
      // literals and unknown symbols
      default:
        while (pos < len && isUnknownContentCharacter(code)) {
          pos++;
          code = text.charCodeAt(pos);
        }
        if (tokenOffset !== pos) {
          value = text.substring(tokenOffset, pos);
          switch (value) {
            case "true":
              return token = 8;
            case "false":
              return token = 9;
            case "null":
              return token = 7;
          }
          return token = 16;
        }
        value += String.fromCharCode(code);
        pos++;
        return token = 16;
    }
  }
  function isUnknownContentCharacter(code) {
    if (isWhiteSpace(code) || isLineBreak(code)) {
      return false;
    }
    switch (code) {
      case 125:
      case 93:
      case 123:
      case 91:
      case 34:
      case 58:
      case 44:
      case 47:
        return false;
    }
    return true;
  }
  function scanNextNonTrivia() {
    let result;
    do {
      result = scanNext();
    } while (result >= 12 && result <= 15);
    return result;
  }
  return {
    setPosition,
    getPosition: () => pos,
    scan: ignoreTrivia ? scanNextNonTrivia : scanNext,
    getToken: () => token,
    getTokenValue: () => value,
    getTokenOffset: () => tokenOffset,
    getTokenLength: () => pos - tokenOffset,
    getTokenStartLine: () => lineStartOffset,
    getTokenStartCharacter: () => tokenOffset - prevTokenLineStartOffset,
    getTokenError: () => scanError
  };
}
function isWhiteSpace(ch) {
  return ch === 32 || ch === 9;
}
function isLineBreak(ch) {
  return ch === 10 || ch === 13;
}
function isDigit(ch) {
  return ch >= 48 && ch <= 57;
}
var CharacterCodes;
(function(CharacterCodes2) {
  CharacterCodes2[CharacterCodes2["lineFeed"] = 10] = "lineFeed";
  CharacterCodes2[CharacterCodes2["carriageReturn"] = 13] = "carriageReturn";
  CharacterCodes2[CharacterCodes2["space"] = 32] = "space";
  CharacterCodes2[CharacterCodes2["_0"] = 48] = "_0";
  CharacterCodes2[CharacterCodes2["_1"] = 49] = "_1";
  CharacterCodes2[CharacterCodes2["_2"] = 50] = "_2";
  CharacterCodes2[CharacterCodes2["_3"] = 51] = "_3";
  CharacterCodes2[CharacterCodes2["_4"] = 52] = "_4";
  CharacterCodes2[CharacterCodes2["_5"] = 53] = "_5";
  CharacterCodes2[CharacterCodes2["_6"] = 54] = "_6";
  CharacterCodes2[CharacterCodes2["_7"] = 55] = "_7";
  CharacterCodes2[CharacterCodes2["_8"] = 56] = "_8";
  CharacterCodes2[CharacterCodes2["_9"] = 57] = "_9";
  CharacterCodes2[CharacterCodes2["a"] = 97] = "a";
  CharacterCodes2[CharacterCodes2["b"] = 98] = "b";
  CharacterCodes2[CharacterCodes2["c"] = 99] = "c";
  CharacterCodes2[CharacterCodes2["d"] = 100] = "d";
  CharacterCodes2[CharacterCodes2["e"] = 101] = "e";
  CharacterCodes2[CharacterCodes2["f"] = 102] = "f";
  CharacterCodes2[CharacterCodes2["g"] = 103] = "g";
  CharacterCodes2[CharacterCodes2["h"] = 104] = "h";
  CharacterCodes2[CharacterCodes2["i"] = 105] = "i";
  CharacterCodes2[CharacterCodes2["j"] = 106] = "j";
  CharacterCodes2[CharacterCodes2["k"] = 107] = "k";
  CharacterCodes2[CharacterCodes2["l"] = 108] = "l";
  CharacterCodes2[CharacterCodes2["m"] = 109] = "m";
  CharacterCodes2[CharacterCodes2["n"] = 110] = "n";
  CharacterCodes2[CharacterCodes2["o"] = 111] = "o";
  CharacterCodes2[CharacterCodes2["p"] = 112] = "p";
  CharacterCodes2[CharacterCodes2["q"] = 113] = "q";
  CharacterCodes2[CharacterCodes2["r"] = 114] = "r";
  CharacterCodes2[CharacterCodes2["s"] = 115] = "s";
  CharacterCodes2[CharacterCodes2["t"] = 116] = "t";
  CharacterCodes2[CharacterCodes2["u"] = 117] = "u";
  CharacterCodes2[CharacterCodes2["v"] = 118] = "v";
  CharacterCodes2[CharacterCodes2["w"] = 119] = "w";
  CharacterCodes2[CharacterCodes2["x"] = 120] = "x";
  CharacterCodes2[CharacterCodes2["y"] = 121] = "y";
  CharacterCodes2[CharacterCodes2["z"] = 122] = "z";
  CharacterCodes2[CharacterCodes2["A"] = 65] = "A";
  CharacterCodes2[CharacterCodes2["B"] = 66] = "B";
  CharacterCodes2[CharacterCodes2["C"] = 67] = "C";
  CharacterCodes2[CharacterCodes2["D"] = 68] = "D";
  CharacterCodes2[CharacterCodes2["E"] = 69] = "E";
  CharacterCodes2[CharacterCodes2["F"] = 70] = "F";
  CharacterCodes2[CharacterCodes2["G"] = 71] = "G";
  CharacterCodes2[CharacterCodes2["H"] = 72] = "H";
  CharacterCodes2[CharacterCodes2["I"] = 73] = "I";
  CharacterCodes2[CharacterCodes2["J"] = 74] = "J";
  CharacterCodes2[CharacterCodes2["K"] = 75] = "K";
  CharacterCodes2[CharacterCodes2["L"] = 76] = "L";
  CharacterCodes2[CharacterCodes2["M"] = 77] = "M";
  CharacterCodes2[CharacterCodes2["N"] = 78] = "N";
  CharacterCodes2[CharacterCodes2["O"] = 79] = "O";
  CharacterCodes2[CharacterCodes2["P"] = 80] = "P";
  CharacterCodes2[CharacterCodes2["Q"] = 81] = "Q";
  CharacterCodes2[CharacterCodes2["R"] = 82] = "R";
  CharacterCodes2[CharacterCodes2["S"] = 83] = "S";
  CharacterCodes2[CharacterCodes2["T"] = 84] = "T";
  CharacterCodes2[CharacterCodes2["U"] = 85] = "U";
  CharacterCodes2[CharacterCodes2["V"] = 86] = "V";
  CharacterCodes2[CharacterCodes2["W"] = 87] = "W";
  CharacterCodes2[CharacterCodes2["X"] = 88] = "X";
  CharacterCodes2[CharacterCodes2["Y"] = 89] = "Y";
  CharacterCodes2[CharacterCodes2["Z"] = 90] = "Z";
  CharacterCodes2[CharacterCodes2["asterisk"] = 42] = "asterisk";
  CharacterCodes2[CharacterCodes2["backslash"] = 92] = "backslash";
  CharacterCodes2[CharacterCodes2["closeBrace"] = 125] = "closeBrace";
  CharacterCodes2[CharacterCodes2["closeBracket"] = 93] = "closeBracket";
  CharacterCodes2[CharacterCodes2["colon"] = 58] = "colon";
  CharacterCodes2[CharacterCodes2["comma"] = 44] = "comma";
  CharacterCodes2[CharacterCodes2["dot"] = 46] = "dot";
  CharacterCodes2[CharacterCodes2["doubleQuote"] = 34] = "doubleQuote";
  CharacterCodes2[CharacterCodes2["minus"] = 45] = "minus";
  CharacterCodes2[CharacterCodes2["openBrace"] = 123] = "openBrace";
  CharacterCodes2[CharacterCodes2["openBracket"] = 91] = "openBracket";
  CharacterCodes2[CharacterCodes2["plus"] = 43] = "plus";
  CharacterCodes2[CharacterCodes2["slash"] = 47] = "slash";
  CharacterCodes2[CharacterCodes2["formFeed"] = 12] = "formFeed";
  CharacterCodes2[CharacterCodes2["tab"] = 9] = "tab";
})(CharacterCodes || (CharacterCodes = {}));

// node_modules/jsonc-parser/lib/esm/impl/string-intern.js
var cachedSpaces = new Array(20).fill(0).map((_, index) => {
  return " ".repeat(index);
});
var maxCachedValues = 200;
var cachedBreakLinesWithSpaces = {
  " ": {
    "\n": new Array(maxCachedValues).fill(0).map((_, index) => {
      return "\n" + " ".repeat(index);
    }),
    "\r": new Array(maxCachedValues).fill(0).map((_, index) => {
      return "\r" + " ".repeat(index);
    }),
    "\r\n": new Array(maxCachedValues).fill(0).map((_, index) => {
      return "\r\n" + " ".repeat(index);
    })
  },
  "	": {
    "\n": new Array(maxCachedValues).fill(0).map((_, index) => {
      return "\n" + "	".repeat(index);
    }),
    "\r": new Array(maxCachedValues).fill(0).map((_, index) => {
      return "\r" + "	".repeat(index);
    }),
    "\r\n": new Array(maxCachedValues).fill(0).map((_, index) => {
      return "\r\n" + "	".repeat(index);
    })
  }
};

// node_modules/jsonc-parser/lib/esm/impl/parser.js
var ParseOptions;
(function(ParseOptions2) {
  ParseOptions2.DEFAULT = {
    allowTrailingComma: false
  };
})(ParseOptions || (ParseOptions = {}));
function parse(text, errors = [], options = ParseOptions.DEFAULT) {
  let currentProperty = null;
  let currentParent = [];
  const previousParents = [];
  function onValue(value) {
    if (Array.isArray(currentParent)) {
      currentParent.push(value);
    } else if (currentProperty !== null) {
      currentParent[currentProperty] = value;
    }
  }
  const visitor = {
    onObjectBegin: () => {
      const object = {};
      onValue(object);
      previousParents.push(currentParent);
      currentParent = object;
      currentProperty = null;
    },
    onObjectProperty: (name) => {
      currentProperty = name;
    },
    onObjectEnd: () => {
      currentParent = previousParents.pop();
    },
    onArrayBegin: () => {
      const array = [];
      onValue(array);
      previousParents.push(currentParent);
      currentParent = array;
      currentProperty = null;
    },
    onArrayEnd: () => {
      currentParent = previousParents.pop();
    },
    onLiteralValue: onValue,
    onError: (error, offset, length) => {
      errors.push({ error, offset, length });
    }
  };
  visit(text, visitor, options);
  return currentParent[0];
}
function visit(text, visitor, options = ParseOptions.DEFAULT) {
  const _scanner = createScanner(text, false);
  const _jsonPath = [];
  let suppressedCallbacks = 0;
  function toNoArgVisit(visitFunction) {
    return visitFunction ? () => suppressedCallbacks === 0 && visitFunction(_scanner.getTokenOffset(), _scanner.getTokenLength(), _scanner.getTokenStartLine(), _scanner.getTokenStartCharacter()) : () => true;
  }
  function toOneArgVisit(visitFunction) {
    return visitFunction ? (arg) => suppressedCallbacks === 0 && visitFunction(arg, _scanner.getTokenOffset(), _scanner.getTokenLength(), _scanner.getTokenStartLine(), _scanner.getTokenStartCharacter()) : () => true;
  }
  function toOneArgVisitWithPath(visitFunction) {
    return visitFunction ? (arg) => suppressedCallbacks === 0 && visitFunction(arg, _scanner.getTokenOffset(), _scanner.getTokenLength(), _scanner.getTokenStartLine(), _scanner.getTokenStartCharacter(), () => _jsonPath.slice()) : () => true;
  }
  function toBeginVisit(visitFunction) {
    return visitFunction ? () => {
      if (suppressedCallbacks > 0) {
        suppressedCallbacks++;
      } else {
        let cbReturn = visitFunction(_scanner.getTokenOffset(), _scanner.getTokenLength(), _scanner.getTokenStartLine(), _scanner.getTokenStartCharacter(), () => _jsonPath.slice());
        if (cbReturn === false) {
          suppressedCallbacks = 1;
        }
      }
    } : () => true;
  }
  function toEndVisit(visitFunction) {
    return visitFunction ? () => {
      if (suppressedCallbacks > 0) {
        suppressedCallbacks--;
      }
      if (suppressedCallbacks === 0) {
        visitFunction(_scanner.getTokenOffset(), _scanner.getTokenLength(), _scanner.getTokenStartLine(), _scanner.getTokenStartCharacter());
      }
    } : () => true;
  }
  const onObjectBegin = toBeginVisit(visitor.onObjectBegin), onObjectProperty = toOneArgVisitWithPath(visitor.onObjectProperty), onObjectEnd = toEndVisit(visitor.onObjectEnd), onArrayBegin = toBeginVisit(visitor.onArrayBegin), onArrayEnd = toEndVisit(visitor.onArrayEnd), onLiteralValue = toOneArgVisitWithPath(visitor.onLiteralValue), onSeparator = toOneArgVisit(visitor.onSeparator), onComment = toNoArgVisit(visitor.onComment), onError = toOneArgVisit(visitor.onError);
  const disallowComments = options && options.disallowComments;
  const allowTrailingComma = options && options.allowTrailingComma;
  function scanNext() {
    while (true) {
      const token = _scanner.scan();
      switch (_scanner.getTokenError()) {
        case 4:
          handleError(
            14
            /* ParseErrorCode.InvalidUnicode */
          );
          break;
        case 5:
          handleError(
            15
            /* ParseErrorCode.InvalidEscapeCharacter */
          );
          break;
        case 3:
          handleError(
            13
            /* ParseErrorCode.UnexpectedEndOfNumber */
          );
          break;
        case 1:
          if (!disallowComments) {
            handleError(
              11
              /* ParseErrorCode.UnexpectedEndOfComment */
            );
          }
          break;
        case 2:
          handleError(
            12
            /* ParseErrorCode.UnexpectedEndOfString */
          );
          break;
        case 6:
          handleError(
            16
            /* ParseErrorCode.InvalidCharacter */
          );
          break;
      }
      switch (token) {
        case 12:
        case 13:
          if (disallowComments) {
            handleError(
              10
              /* ParseErrorCode.InvalidCommentToken */
            );
          } else {
            onComment();
          }
          break;
        case 16:
          handleError(
            1
            /* ParseErrorCode.InvalidSymbol */
          );
          break;
        case 15:
        case 14:
          break;
        default:
          return token;
      }
    }
  }
  function handleError(error, skipUntilAfter = [], skipUntil = []) {
    onError(error);
    if (skipUntilAfter.length + skipUntil.length > 0) {
      let token = _scanner.getToken();
      while (token !== 17) {
        if (skipUntilAfter.indexOf(token) !== -1) {
          scanNext();
          break;
        } else if (skipUntil.indexOf(token) !== -1) {
          break;
        }
        token = scanNext();
      }
    }
  }
  function parseString2(isValue) {
    const value = _scanner.getTokenValue();
    if (isValue) {
      onLiteralValue(value);
    } else {
      onObjectProperty(value);
      _jsonPath.push(value);
    }
    scanNext();
    return true;
  }
  function parseLiteral() {
    switch (_scanner.getToken()) {
      case 11:
        const tokenValue = _scanner.getTokenValue();
        let value = Number(tokenValue);
        if (isNaN(value)) {
          handleError(
            2
            /* ParseErrorCode.InvalidNumberFormat */
          );
          value = 0;
        }
        onLiteralValue(value);
        break;
      case 7:
        onLiteralValue(null);
        break;
      case 8:
        onLiteralValue(true);
        break;
      case 9:
        onLiteralValue(false);
        break;
      default:
        return false;
    }
    scanNext();
    return true;
  }
  function parseProperty() {
    if (_scanner.getToken() !== 10) {
      handleError(3, [], [
        2,
        5
        /* SyntaxKind.CommaToken */
      ]);
      return false;
    }
    parseString2(false);
    if (_scanner.getToken() === 6) {
      onSeparator(":");
      scanNext();
      if (!parseValue()) {
        handleError(4, [], [
          2,
          5
          /* SyntaxKind.CommaToken */
        ]);
      }
    } else {
      handleError(5, [], [
        2,
        5
        /* SyntaxKind.CommaToken */
      ]);
    }
    _jsonPath.pop();
    return true;
  }
  function parseObject() {
    onObjectBegin();
    scanNext();
    let needsComma = false;
    while (_scanner.getToken() !== 2 && _scanner.getToken() !== 17) {
      if (_scanner.getToken() === 5) {
        if (!needsComma) {
          handleError(4, [], []);
        }
        onSeparator(",");
        scanNext();
        if (_scanner.getToken() === 2 && allowTrailingComma) {
          break;
        }
      } else if (needsComma) {
        handleError(6, [], []);
      }
      if (!parseProperty()) {
        handleError(4, [], [
          2,
          5
          /* SyntaxKind.CommaToken */
        ]);
      }
      needsComma = true;
    }
    onObjectEnd();
    if (_scanner.getToken() !== 2) {
      handleError(7, [
        2
        /* SyntaxKind.CloseBraceToken */
      ], []);
    } else {
      scanNext();
    }
    return true;
  }
  function parseArray2() {
    onArrayBegin();
    scanNext();
    let isFirstElement = true;
    let needsComma = false;
    while (_scanner.getToken() !== 4 && _scanner.getToken() !== 17) {
      if (_scanner.getToken() === 5) {
        if (!needsComma) {
          handleError(4, [], []);
        }
        onSeparator(",");
        scanNext();
        if (_scanner.getToken() === 4 && allowTrailingComma) {
          break;
        }
      } else if (needsComma) {
        handleError(6, [], []);
      }
      if (isFirstElement) {
        _jsonPath.push(0);
        isFirstElement = false;
      } else {
        _jsonPath[_jsonPath.length - 1]++;
      }
      if (!parseValue()) {
        handleError(4, [], [
          4,
          5
          /* SyntaxKind.CommaToken */
        ]);
      }
      needsComma = true;
    }
    onArrayEnd();
    if (!isFirstElement) {
      _jsonPath.pop();
    }
    if (_scanner.getToken() !== 4) {
      handleError(8, [
        4
        /* SyntaxKind.CloseBracketToken */
      ], []);
    } else {
      scanNext();
    }
    return true;
  }
  function parseValue() {
    switch (_scanner.getToken()) {
      case 3:
        return parseArray2();
      case 1:
        return parseObject();
      case 10:
        return parseString2(true);
      default:
        return parseLiteral();
    }
  }
  scanNext();
  if (_scanner.getToken() === 17) {
    if (options.allowEmptyContent) {
      return true;
    }
    handleError(4, [], []);
    return false;
  }
  if (!parseValue()) {
    handleError(4, [], []);
    return false;
  }
  if (_scanner.getToken() !== 17) {
    handleError(9, [], []);
  }
  return true;
}

// node_modules/jsonc-parser/lib/esm/main.js
var ScanError;
(function(ScanError2) {
  ScanError2[ScanError2["None"] = 0] = "None";
  ScanError2[ScanError2["UnexpectedEndOfComment"] = 1] = "UnexpectedEndOfComment";
  ScanError2[ScanError2["UnexpectedEndOfString"] = 2] = "UnexpectedEndOfString";
  ScanError2[ScanError2["UnexpectedEndOfNumber"] = 3] = "UnexpectedEndOfNumber";
  ScanError2[ScanError2["InvalidUnicode"] = 4] = "InvalidUnicode";
  ScanError2[ScanError2["InvalidEscapeCharacter"] = 5] = "InvalidEscapeCharacter";
  ScanError2[ScanError2["InvalidCharacter"] = 6] = "InvalidCharacter";
})(ScanError || (ScanError = {}));
var SyntaxKind;
(function(SyntaxKind2) {
  SyntaxKind2[SyntaxKind2["OpenBraceToken"] = 1] = "OpenBraceToken";
  SyntaxKind2[SyntaxKind2["CloseBraceToken"] = 2] = "CloseBraceToken";
  SyntaxKind2[SyntaxKind2["OpenBracketToken"] = 3] = "OpenBracketToken";
  SyntaxKind2[SyntaxKind2["CloseBracketToken"] = 4] = "CloseBracketToken";
  SyntaxKind2[SyntaxKind2["CommaToken"] = 5] = "CommaToken";
  SyntaxKind2[SyntaxKind2["ColonToken"] = 6] = "ColonToken";
  SyntaxKind2[SyntaxKind2["NullKeyword"] = 7] = "NullKeyword";
  SyntaxKind2[SyntaxKind2["TrueKeyword"] = 8] = "TrueKeyword";
  SyntaxKind2[SyntaxKind2["FalseKeyword"] = 9] = "FalseKeyword";
  SyntaxKind2[SyntaxKind2["StringLiteral"] = 10] = "StringLiteral";
  SyntaxKind2[SyntaxKind2["NumericLiteral"] = 11] = "NumericLiteral";
  SyntaxKind2[SyntaxKind2["LineCommentTrivia"] = 12] = "LineCommentTrivia";
  SyntaxKind2[SyntaxKind2["BlockCommentTrivia"] = 13] = "BlockCommentTrivia";
  SyntaxKind2[SyntaxKind2["LineBreakTrivia"] = 14] = "LineBreakTrivia";
  SyntaxKind2[SyntaxKind2["Trivia"] = 15] = "Trivia";
  SyntaxKind2[SyntaxKind2["Unknown"] = 16] = "Unknown";
  SyntaxKind2[SyntaxKind2["EOF"] = 17] = "EOF";
})(SyntaxKind || (SyntaxKind = {}));
var parse2 = parse;
var ParseErrorCode;
(function(ParseErrorCode2) {
  ParseErrorCode2[ParseErrorCode2["InvalidSymbol"] = 1] = "InvalidSymbol";
  ParseErrorCode2[ParseErrorCode2["InvalidNumberFormat"] = 2] = "InvalidNumberFormat";
  ParseErrorCode2[ParseErrorCode2["PropertyNameExpected"] = 3] = "PropertyNameExpected";
  ParseErrorCode2[ParseErrorCode2["ValueExpected"] = 4] = "ValueExpected";
  ParseErrorCode2[ParseErrorCode2["ColonExpected"] = 5] = "ColonExpected";
  ParseErrorCode2[ParseErrorCode2["CommaExpected"] = 6] = "CommaExpected";
  ParseErrorCode2[ParseErrorCode2["CloseBraceExpected"] = 7] = "CloseBraceExpected";
  ParseErrorCode2[ParseErrorCode2["CloseBracketExpected"] = 8] = "CloseBracketExpected";
  ParseErrorCode2[ParseErrorCode2["EndOfFileExpected"] = 9] = "EndOfFileExpected";
  ParseErrorCode2[ParseErrorCode2["InvalidCommentToken"] = 10] = "InvalidCommentToken";
  ParseErrorCode2[ParseErrorCode2["UnexpectedEndOfComment"] = 11] = "UnexpectedEndOfComment";
  ParseErrorCode2[ParseErrorCode2["UnexpectedEndOfString"] = 12] = "UnexpectedEndOfString";
  ParseErrorCode2[ParseErrorCode2["UnexpectedEndOfNumber"] = 13] = "UnexpectedEndOfNumber";
  ParseErrorCode2[ParseErrorCode2["InvalidUnicode"] = 14] = "InvalidUnicode";
  ParseErrorCode2[ParseErrorCode2["InvalidEscapeCharacter"] = 15] = "InvalidEscapeCharacter";
  ParseErrorCode2[ParseErrorCode2["InvalidCharacter"] = 16] = "InvalidCharacter";
})(ParseErrorCode || (ParseErrorCode = {}));

// node_modules/smol-toml/dist/error.js
/*!
 * Copyright (c) Squirrel Chat et al., All rights reserved.
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this
 *    list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
function getLineColFromPtr(string, ptr) {
  let lines = string.slice(0, ptr).split(/\r?\n/);
  return [lines.length, lines.pop().length + 1];
}
function makeCodeBlock(string, line, column) {
  let lines = string.split(/\r?\n/);
  let codeblock = "";
  let numberLen = (Math.log10(line + 1) | 0) + 1;
  for (let i2 = line - 1; i2 <= line + 1; i2++) {
    let l = lines[i2 - 1];
    if (!l)
      continue;
    codeblock += i2.toString().padEnd(numberLen, " ");
    codeblock += ":  ";
    codeblock += l;
    codeblock += "\n";
    if (i2 === line) {
      codeblock += " ".repeat(numberLen + column + 2);
      codeblock += "^\n";
    }
  }
  return codeblock;
}
var TomlError = class _TomlError extends Error {
  line;
  column;
  codeblock;
  constructor(message, options) {
    const [line, column] = getLineColFromPtr(options.toml, options.ptr);
    const codeblock = makeCodeBlock(options.toml, line, column);
    super(`Invalid TOML document: ${message}

${codeblock}`, options);
    this.line = line;
    this.column = column;
    this.codeblock = codeblock;
  }
  /** @internal */
  static x(message, ctx, ptr) {
    throw new _TomlError(message, { toml: ctx.s, ptr: ptr ?? ctx.p });
  }
};

// node_modules/smol-toml/dist/primitive.js
/*!
 * Copyright (c) Squirrel Chat et al., All rights reserved.
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this
 *    list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
function parseString(ctx) {
  let startPtr = ctx.p;
  let c = ctx.s.charCodeAt(ctx.p++);
  let first = c;
  let isLiteral = c === 39;
  let isMultiline = c === ctx.s.charCodeAt(ctx.p) && c === ctx.s.charCodeAt(ctx.p + 1);
  if (isMultiline) {
    if ((c = ctx.s.charCodeAt(ctx.p += 2)) === 10)
      ctx.p++;
    else if (c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10)
      ctx.p += 2;
  }
  let parsed = "";
  let sliceStart = ctx.p;
  let state = 0;
  for (; ctx.p < ctx.s.length; ctx.p++) {
    c = ctx.s.charCodeAt(ctx.p);
    if (isMultiline && (c === 10 || c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10)) {
      state = state && 3;
    } else if (c < 32 && c !== 9 || c === 127) {
      TomlError.x("control characters are not allowed in strings", ctx);
    } else if ((!state || state === 3) && c === first && (!isMultiline || ctx.s.charCodeAt(ctx.p + 1) === first && ctx.s.charCodeAt(ctx.p + 2) === first)) {
      if (isMultiline) {
        if (ctx.s.charCodeAt(ctx.p + 3) === first)
          ctx.p++;
        if (ctx.s.charCodeAt(ctx.p + 3) === first)
          ctx.p++;
      }
      if (!state) {
        let s = ctx.s.slice(sliceStart, ctx.p);
        parsed = parsed ? parsed + s : s;
      }
      ctx.p += isMultiline ? 3 : 1;
      return parsed;
    } else if (!state) {
      if (!isLiteral && c === 92) {
        parsed += ctx.s.slice(sliceStart, sliceStart = ctx.p);
        state = 1;
      }
    } else if (state === 1) {
      if (c === 120 || c === 117 || c === 85) {
        let errPtr = ctx.p++ - 1;
        let value = 0;
        let len = c === 120 ? 2 : c === 117 ? 4 : 8;
        for (let j = 0; j < len; j++, ctx.p++) {
          let hex = ctx.s.charCodeAt(ctx.p);
          let digit = (
            /* 0-9 */
            hex >= 48 && hex <= 57 ? hex - 48 : (
              /* A-F */
              hex >= 65 && hex <= 70 ? hex - 65 + 10 : (
                /* a-f */
                hex >= 97 && hex <= 102 ? hex - 97 + 10 : -1
              )
            )
          );
          if (digit < 0)
            TomlError.x("invalid non-hex character in unicode escape", ctx);
          value = value << 4 | digit;
        }
        if (value < 0 || value > 1114111 || value >= 55296 && value <= 57343) {
          TomlError.x("invalid unicode escape", ctx, errPtr);
        }
        parsed += String.fromCodePoint(value);
        sliceStart = ctx.p--;
        state = 0;
      } else if (isMultiline && (c === 32 || c === 9)) {
        state = 2;
      } else {
        if (c === 98)
          parsed += "\b";
        else if (c === 116)
          parsed += "	";
        else if (c === 110)
          parsed += "\n";
        else if (c === 102)
          parsed += "\f";
        else if (c === 114)
          parsed += "\r";
        else if (c === 101)
          parsed += "\x1B";
        else if (c === 34)
          parsed += '"';
        else if (c === 92)
          parsed += "\\";
        else
          TomlError.x("unrecognised escape sequence", ctx);
        sliceStart = ctx.p + 1;
        state = 0;
      }
    } else if (c !== 32 && c !== 9) {
      if (state === 2)
        TomlError.x("invalid escape: only line-ending whitespace may be escaped", ctx, sliceStart);
      state = !isLiteral && c === 92 ? 1 : 0;
      sliceStart = ctx.p;
    }
  }
  TomlError.x("unfinished string", ctx, startPtr);
}

// node_modules/smol-toml/dist/date.js
/*!
 * Copyright (c) Squirrel Chat et al., All rights reserved.
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this
 *    list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
var DATE_TIME_RE = /^(\d{4}-\d{2}-\d{2})?[Tt ]?(?:(\d{2}):\d{2}(?::\d{2}(?:\.\d+)?)?)?(Z|z|[-+]\d{2}:\d{2})?$/i;
var TomlDate = class _TomlDate extends Date {
  #hasDate = false;
  #hasTime = false;
  #offset = null;
  constructor(date, fasttype, unsafeDelim) {
    let hasDate = true;
    let hasTime = true;
    let offset = "Z";
    let c;
    if (typeof date === "string") {
      if (fasttype)
        prep: {
          if (fasttype < 3) {
            if (+date.slice(11, 13) > 23) {
              date = "";
              break prep;
            }
            if (fasttype === 2) {
              offset = null;
              date += "Z";
            } else if ((c = date.charCodeAt(date.length - 1)) !== 90 && c !== 122) {
              offset = date.slice(date.length - 6);
            }
            if (unsafeDelim)
              date = date.slice(0, 10) + "T" + date.slice(11);
          } else if (fasttype === 4) {
            date = +date.slice(0, 2) > 23 ? "" : `0000-01-01T${date}Z`;
          }
          hasDate = fasttype !== 4;
          hasTime = fasttype !== 3;
        }
      else {
        let match = date.match(DATE_TIME_RE);
        if (match) {
          if (!match[1]) {
            hasDate = false;
            date = `0000-01-01T${date}`;
          }
          hasTime = !!match[2];
          hasTime && date[10] === " " && (date = date.replace(" ", "T"));
          if (match[2] && +match[2] > 23) {
            date = "";
          } else {
            offset = match[3] || null;
            if (!offset && hasTime)
              date += "Z";
          }
        } else {
          date = "";
        }
      }
    }
    super(date);
    if (!isNaN(this.getTime())) {
      this.#hasDate = hasDate;
      this.#hasTime = hasTime;
      this.#offset = offset;
    }
  }
  isDateTime() {
    return this.#hasDate && this.#hasTime;
  }
  isLocal() {
    return !this.#hasDate || !this.#hasTime || !this.#offset;
  }
  isDate() {
    return this.#hasDate && !this.#hasTime;
  }
  isTime() {
    return this.#hasTime && !this.#hasDate;
  }
  isValid() {
    return this.#hasDate || this.#hasTime;
  }
  toISOString() {
    let iso2 = super.toISOString();
    if (this.isDate())
      return iso2.slice(0, 10);
    if (this.isTime())
      return iso2.slice(11, 23);
    if (this.#offset === null)
      return iso2.slice(0, -1);
    if (this.#offset === "Z" || this.#offset === "z")
      return iso2;
    let offset = +this.#offset.slice(1, 3) * 60 + +this.#offset.slice(4, 6);
    offset = this.#offset[0] === "-" ? offset : -offset;
    let offsetDate = new Date(this.getTime() - offset * 6e4);
    return offsetDate.toISOString().slice(0, -1) + this.#offset;
  }
  static wrapAsOffsetDateTime(jsDate, offset = "Z") {
    let date = new _TomlDate(jsDate);
    date.#offset = offset;
    return date;
  }
  static wrapAsLocalDateTime(jsDate) {
    let date = new _TomlDate(jsDate);
    date.#offset = null;
    return date;
  }
  static wrapAsLocalDate(jsDate) {
    let date = new _TomlDate(jsDate);
    date.#hasTime = false;
    date.#offset = null;
    return date;
  }
  static wrapAsLocalTime(jsDate) {
    let date = new _TomlDate(jsDate);
    date.#hasDate = false;
    date.#offset = null;
    return date;
  }
};

// node_modules/smol-toml/dist/extract.js
/*!
 * Copyright (c) Squirrel Chat et al., All rights reserved.
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this
 *    list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
function isDigit2(char, base = 10) {
  return base === 16 ? char > 47 && char < 58 || char > 64 && char < 71 || char > 96 && char < 103 : char > 47 && char < 48 + base;
}
function isEndOfValue(char, delim) {
  return char === 32 || char === 9 || char === 10 || char === 13 || // Structure end or next value delimiter
  delim && (char === delim || char === 44) || // Comment
  char === 35;
}
function extractValue(ctx, end) {
  let errPtr = ctx.p;
  let c = ctx.s.charCodeAt(ctx.p);
  if (c === 91 || c === 123) {
    ctx.d-- || TomlError.x("document contains excessively nested structures. aborting.", ctx);
    let value = c === 91 ? parseArray(ctx) : parseInlineTable(ctx);
    ctx.d++;
    return value;
  }
  if (c === 34 || c === 39) {
    return parseString(ctx);
  }
  if (c === 116) {
    if (ctx.s.charCodeAt(++ctx.p) !== 114 || ctx.s.charCodeAt(++ctx.p) !== 117 || ctx.s.charCodeAt(++ctx.p) !== 101)
      TomlError.x("invalid value", ctx, errPtr);
    return ctx.p++, true;
  }
  if (c === 102) {
    if (ctx.s.charCodeAt(++ctx.p) !== 97 || ctx.s.charCodeAt(++ctx.p) !== 108 || ctx.s.charCodeAt(++ctx.p) !== 115 || ctx.s.charCodeAt(++ctx.p) !== 101)
      TomlError.x("invalid value", ctx, errPtr);
    return ctx.p++, false;
  }
  if (c === 43 || c === 45) {
    return parseNumber(ctx, ctx.p, ctx.s.charCodeAt(++ctx.p), 44 - c, end);
  }
  if (ctx.s.charCodeAt(ctx.p + 4) === 45 && ctx.s.charCodeAt(ctx.p + 7) === 45) {
    return parseDate(ctx, c, end);
  }
  if (ctx.s.charCodeAt(ctx.p + 2) === 58) {
    return parseTime(ctx, c, end);
  }
  return parseNumber(ctx, ctx.p, c, 0, end);
}
function parseNumber(ctx, startPtr, startChr, sign, endChr) {
  let c = startChr;
  let state = 0;
  let hasUnderscores = false;
  if (c === 105) {
    if (ctx.s.charCodeAt(++ctx.p) !== 110 || ctx.s.charCodeAt(++ctx.p) !== 102)
      TomlError.x("invalid value", ctx, startPtr);
    return ctx.p++, (sign || 1) / 0;
  }
  if (c === 110) {
    if (ctx.s.charCodeAt(++ctx.p) !== 97 || ctx.s.charCodeAt(++ctx.p) !== 110)
      TomlError.x("invalid value", ctx, startPtr);
    return ctx.p++, NaN;
  }
  if (c === 48) {
    if (++ctx.p >= ctx.s.length || isEndOfValue(c = ctx.s.charCodeAt(ctx.p), endChr))
      return ctx.bi === true ? 0n : 0;
    if (!sign) {
      if (c === 120)
        return parseIntegerBaseN(ctx, startPtr, 16, endChr);
      else if (c === 98)
        return parseIntegerBaseN(ctx, startPtr, 2, endChr);
      else if (c === 111)
        return parseIntegerBaseN(ctx, startPtr, 8, endChr);
    }
    if (c === 46)
      state = 2;
    else if (c === 101 || c === 69)
      state = 4;
    else
      TomlError.x("illegal leading zero", ctx, startPtr);
  } else if (!isDigit2(c))
    TomlError.x("invalid value", ctx, startPtr);
  while (++ctx.p < ctx.s.length && (c = ctx.s.charCodeAt(ctx.p), !isEndOfValue(c, endChr))) {
    if (!state)
      state = 1;
    if (c === 95) {
      if (!(state & 1))
        TomlError.x("illegal underscore", ctx);
      state += 11;
      hasUnderscores = true;
    } else if (state === 1 && c === 46)
      state = 2;
    else if ((state === 1 || state === 3) && (c === 101 || c === 69))
      state = 4;
    else if (state === 4 && (c === 43 || c === 45)) {
      state = 6;
    } else if (!isDigit2(c))
      TomlError.x(`illegal character in numeric literal`, ctx);
    else if (state > 9)
      state -= 11;
    else if (!(state & 1))
      state++;
  }
  if (!state) {
    let val = (startChr - 48) * (sign || 1);
    return ctx.bi === true ? BigInt(val) : val;
  }
  if (!(state & 1))
    TomlError.x("unfinished numeric value", ctx, startPtr);
  let str = ctx.s.slice(startPtr, ctx.p);
  if (hasUnderscores)
    str = str.replaceAll("_", "");
  return state > 1 ? parseFloat(str) : parseInteger(ctx, str, 10, startPtr);
}
function parseIntegerBaseN(ctx, startPtr, base, endChr) {
  let c, underscore = 1;
  while (++ctx.p < ctx.s.length && (c = ctx.s.charCodeAt(ctx.p), !isEndOfValue(c, endChr))) {
    if (c === 95) {
      if (underscore & 1)
        TomlError.x("illegal underscore", ctx);
      underscore = 3;
    } else if (!isDigit2(c, base))
      TomlError.x(`illegal character in numeric literal`, ctx);
    else if (underscore & 1)
      underscore--;
  }
  if (underscore & 1)
    TomlError.x("unfinished numeric value", ctx);
  let str = ctx.s.slice(startPtr + 2, ctx.p);
  if (underscore)
    str = str.replaceAll("_", "");
  return parseInteger(ctx, str, base, startPtr);
}
function parseInteger(ctx, str, base, startPtr) {
  if (ctx.bi !== true)
    int: {
      let val = parseInt(str, base);
      if (!Number.isSafeInteger(val)) {
        if (ctx.bi)
          break int;
        TomlError.x("integer value cannot be represented losslessly", ctx, startPtr);
      }
      return val;
    }
  return base === 10 ? BigInt(str) : BigInt((base === 2 ? "0b" : base === 8 ? "0o" : "0x") + str);
}
function parseDate(ctx, c, endChr) {
  let startPtr = ctx.p++, unsafeSeparator;
  if (!isDigit2(c) || !isDigit2(ctx.s.charCodeAt(ctx.p++)) || !isDigit2(ctx.s.charCodeAt(ctx.p++)) || !isDigit2(ctx.s.charCodeAt(ctx.p++))) {
    return parseNumber(ctx, ctx.p = startPtr, c, 0, endChr);
  }
  ctx.p += 5;
  if (!isDigit2(ctx.s.charCodeAt(ctx.p++)))
    TomlError.x("invalid date-time: date part is malformed", ctx, startPtr);
  if (ctx.p >= ctx.s.length || ((c = ctx.s.charCodeAt(ctx.p)) !== 32 || (unsafeSeparator = true, !isDigit2(ctx.s.charCodeAt(ctx.p + 1)))) && c !== 84 && c !== 116) {
    let t2 = ctx.s.slice(startPtr, ctx.p);
    return readDate(ctx, t2, 3, false, startPtr);
  }
  if (ctx.s.charCodeAt(ctx.p += 3) !== 58)
    TomlError.x("invalid date-time: time part is malformed", ctx, startPtr);
  if (ctx.s.charCodeAt(ctx.p += 3) === 58)
    ctx.p += 3;
  if (ctx.s.charCodeAt(ctx.p) === 46)
    while (isDigit2(ctx.s.charCodeAt(++ctx.p)))
      ;
  if (c = ctx.s.charCodeAt(ctx.p)) {
    if (c === 90 || c === 122) {
      let t2 = ctx.s.slice(startPtr, ++ctx.p);
      return readDate(ctx, t2, 1, unsafeSeparator, startPtr, "[+00:00]");
    }
    if (c === 43 || c === 45) {
      let t2 = ctx.s.slice(startPtr, ctx.p += 6);
      return readDate(ctx, t2, 1, unsafeSeparator, startPtr, !ctx.ld && "[" + ctx.s.slice(ctx.p - 6, ctx.p) + "]");
    }
  }
  let t = ctx.s.slice(startPtr, ctx.p);
  return readDate(ctx, t, 2, unsafeSeparator, startPtr);
}
function parseTime(ctx, c, endChr) {
  let start = ctx.p;
  if (!isDigit2(c) || !isDigit2(ctx.s.charCodeAt(++ctx.p))) {
    return parseNumber(ctx, --ctx.p, c, 0, endChr);
  }
  if (ctx.s.charCodeAt(ctx.p += 4) === 58)
    ctx.p += 3;
  if (ctx.s.charCodeAt(ctx.p) === 46)
    while (isDigit2(ctx.s.charCodeAt(++ctx.p)))
      ;
  let t = ctx.s.slice(start, ctx.p);
  return readDate(ctx, t, 4, false, start);
}
function readDate(ctx, str, type, unsafeDelim, errPtr, temporalSuffix) {
  if (ctx.ld) {
    let date = new TomlDate(str, type, unsafeDelim);
    if (!date.isValid())
      TomlError.x("invalid date", ctx, errPtr);
    return date;
  }
  try {
    if (temporalSuffix)
      str += temporalSuffix;
    switch (type) {
      case 1:
        return Temporal.ZonedDateTime.from(str);
      case 2:
        return Temporal.PlainDateTime.from(str);
      case 3:
        return Temporal.PlainDate.from(str);
      case 4:
        return Temporal.PlainTime.from(str);
    }
  } catch (e) {
    TomlError.x(e instanceof Error ? e.message : "" + e, ctx, errPtr);
  }
}

// node_modules/smol-toml/dist/util.js
/*!
 * Copyright (c) Squirrel Chat et al., All rights reserved.
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this
 *    list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
function skipComment(ctx) {
  for (; ctx.p < ctx.s.length; ctx.p++) {
    let c = ctx.s.charCodeAt(ctx.p);
    if (c === 10)
      break;
    if (c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10) {
      ctx.p++;
      break;
    }
    if (c < 32 && c !== 9 || c === 127) {
      TomlError.x("control characters are not allowed in comments", ctx);
    }
  }
}
function skipVoid(ctx, banNewLines, banComments) {
  let c;
  while (ctx.p < ctx.s.length) {
    while (ctx.p < ctx.s.length && ((c = ctx.s.charCodeAt(ctx.p)) === 32 || c === 9 || !banNewLines && (c === 10 || c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10)))
      ctx.p++;
    if (banComments || c !== 35)
      break;
    skipComment(ctx);
  }
}

// node_modules/smol-toml/dist/struct.js
/*!
 * Copyright (c) Squirrel Chat et al., All rights reserved.
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this
 *    list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
function parseKey(ctx, end = 61) {
  let startPtr;
  let state = 0;
  let parsed = [];
  let sliceStart;
  let c = ctx.s.charCodeAt(startPtr = ctx.p);
  do {
    if (c === end) {
      if (!state)
        TomlError.x("unexpected end of key", ctx);
      if (state === 1)
        parsed.push(ctx.s.slice(sliceStart, ctx.p));
      return ctx.p++, parsed;
    } else if (c === 46) {
      if (!state)
        TomlError.x("illegal empty bare key", ctx);
      if (state === 1)
        parsed.push(ctx.s.slice(sliceStart, ctx.p));
      state = 0;
    } else if (!state && (c === 34 || c === 39)) {
      if (c === ctx.s.charCodeAt(ctx.p + 1) && c === ctx.s.charCodeAt(ctx.p + 2))
        TomlError.x("illegal quoted key: multiline strings are not allowed", ctx);
      parsed.push(parseString(ctx));
      state = 2;
      ctx.p--;
    } else if (c === 32 || c === 9) {
      if (state === 1) {
        parsed.push(ctx.s.slice(sliceStart, ctx.p));
        state = 2;
      }
    } else if (state === 2 || c < 48 && c !== 45 || c > 57 && c < 65 || c > 90 && c < 97 && c !== 95 || c > 122) {
      TomlError.x("illegal character in key", ctx);
    } else if (!state) {
      state = 1;
      sliceStart = ctx.p;
    }
  } while (c = ctx.s.charCodeAt(++ctx.p));
  TomlError.x("incomplete key-value: cannot find end of key", ctx, startPtr);
}
function parseInlineTable(ctx) {
  let startPtr = ctx.p++;
  let res = /* @__PURE__ */ Object.create(null);
  let seen = /* @__PURE__ */ new Set();
  let c;
  while (ctx.p < ctx.s.length) {
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p)) === 125) {
      ctx.p++;
      return res;
    }
    let k;
    let t = res;
    let hasOwn = false;
    let errPtr = ctx.p;
    let key = parseKey(ctx);
    for (let i2 = 0; i2 < key.length; i2++) {
      if (i2)
        t = hasOwn ? t[k] : t[k] = /* @__PURE__ */ Object.create(null);
      k = key[i2];
      if ((hasOwn = Object.hasOwn(t, k)) && (typeof t[k] !== "object" || seen.has(t[k]))) {
        TomlError.x("trying to redefine an already defined value", ctx, errPtr);
      }
      let unsafe = k === "__proto__";
      if (ctx.uk && (unsafe || k === "constructor")) {
        t = ctx.uk !== 1 && TomlError.x("document contains an unsafe property", ctx, errPtr);
        break;
      }
      if (!hasOwn && unsafe) {
        Object.defineProperty(t, k, { enumerable: true, configurable: true, writable: true });
      }
    }
    if (hasOwn) {
      TomlError.x("trying to redefine an already defined value", ctx, errPtr);
    }
    skipVoid(ctx, true, true);
    let value = extractValue(
      ctx,
      125
      /* } */
    );
    if (t && typeof (t[k] = value) === "object")
      seen.add(value);
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p++)) === 125) {
      return res;
    }
    if (c !== 44)
      TomlError.x("expected comma or end of structure", ctx, ctx.p - 1);
  }
  TomlError.x("unfinished table", ctx, startPtr);
}
function parseArray(ctx) {
  let startPtr = ctx.p++;
  let res = [];
  let c;
  while (ctx.p < ctx.s.length) {
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p)) === 93) {
      ctx.p++;
      return res;
    }
    res.push(extractValue(
      ctx,
      93
      /* ] */
    ));
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p++)) === 93) {
      return res;
    }
    if (c !== 44)
      TomlError.x("expected comma or end of structure", ctx, ctx.p - 1);
  }
  TomlError.x("unfinished array", ctx, startPtr);
}

// node_modules/smol-toml/dist/parse.js
/*!
 * Copyright (c) Squirrel Chat et al., All rights reserved.
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this
 *    list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
function peekTable(ctx, key, table, meta, type) {
  let t = table;
  let m = meta;
  let k;
  let hasOwn = false;
  let state;
  for (let i2 = 0; i2 < key.length; i2++) {
    if (i2) {
      t = hasOwn ? t[k] : t[k] = /* @__PURE__ */ Object.create(null);
      m = (state = m[k]).c;
      if (type === 0 && (state.t === 1 || state.t === 2)) {
        return null;
      }
      if (state.t === 2) {
        let l = t.length - 1;
        t = t[l];
        m = m[l].c;
      }
    }
    k = key[i2];
    if ((hasOwn = Object.hasOwn(t, k)) && m[k]?.t === 0 && m[k]?.d) {
      return null;
    }
    if (!hasOwn) {
      let unsafe = k === "__proto__";
      if (ctx.uk && (unsafe || k === "constructor"))
        return false;
      if (unsafe) {
        Object.defineProperty(t, k, { enumerable: true, configurable: true, writable: true });
        Object.defineProperty(m, k, { enumerable: true, configurable: true, writable: true });
      }
      m[k] = {
        t: i2 < key.length - 1 && type === 2 ? 3 : type,
        d: false,
        i: 0,
        c: /* @__PURE__ */ Object.create(null)
      };
    }
  }
  state = m[k];
  if (state.t !== type && !(type === 1 && state.t === 3)) {
    return null;
  }
  if (type === 2) {
    if (!state.d) {
      state.d = true;
      t[k] = [];
    }
    t[k].push(t = /* @__PURE__ */ Object.create(null));
    state.c[state.i++] = state = { t: 1, d: false, i: 0, c: /* @__PURE__ */ Object.create(null) };
  }
  if (state.d) {
    return null;
  }
  state.d = true;
  if (type === 1) {
    t = hasOwn ? t[k] : t[k] = /* @__PURE__ */ Object.create(null);
  } else if (type === 0 && hasOwn) {
    return null;
  }
  return [k, t, state.c];
}
function validateTablePeek(ctx, peek, ptr) {
  if (peek === null || ctx.uk === 2)
    TomlError.x(peek === null ? "trying to redefine an already defined table or value" : "document contains an unsafe property", ctx, ptr);
}
function parse3(toml, options = {}) {
  let ctx = {
    s: toml,
    p: 0,
    d: options.maxDepth ?? 1e3,
    bi: options.integersAsBigInt ?? false,
    ld: options.useLegacyDate ?? true,
    uk: options.unsafeKeyBehaviour === "throw" ? 2 : options.unsafeKeyBehaviour === "drop" ? 1 : 0
  };
  let res = /* @__PURE__ */ Object.create(null);
  let meta = /* @__PURE__ */ Object.create(null);
  let tmp;
  let skipping = false;
  let tbl = res;
  let m = meta;
  if (toml.charCodeAt(0) === 65279)
    ctx.p++;
  skipVoid(ctx);
  while (ctx.p < toml.length) {
    if (toml.charCodeAt(ctx.p) === 91) {
      let isTableArray = toml.charCodeAt(++ctx.p) === 91;
      tmp = ctx.p += +isTableArray;
      skipping = false;
      let k = parseKey(
        ctx,
        93
        /* ] */
      );
      if (isTableArray) {
        if (toml.charCodeAt(ctx.p) !== 93) {
          TomlError.x("expected end of table array declaration", ctx);
        }
        ctx.p++;
      }
      let p = peekTable(
        ctx,
        k,
        res,
        meta,
        isTableArray ? 2 : 1
        /* Type.EXPLICIT */
      );
      if (!p) {
        validateTablePeek(ctx, p, tmp);
        skipping = true;
      } else {
        m = p[2];
        tbl = p[1];
      }
    } else {
      tmp = ctx.p;
      let k = parseKey(ctx);
      let p = peekTable(
        ctx,
        k,
        tbl,
        m,
        0
        /* Type.DOTTED */
      );
      if (!p && !skipping)
        validateTablePeek(ctx, p, tmp);
      skipVoid(ctx, true, true);
      let v = extractValue(ctx, void 0);
      if (p && !skipping)
        p[1][p[0]] = v;
    }
    skipVoid(ctx, true);
    if (ctx.p < toml.length && (tmp = toml.charCodeAt(ctx.p)) !== 10 && (tmp !== 13 || toml.charCodeAt(ctx.p + 1) !== 10)) {
      TomlError.x("each key-value declaration must be followed by an end-of-line", ctx);
    }
    skipVoid(ctx);
  }
  return res;
}

// node_modules/smol-toml/dist/stringify.js
/*!
 * Copyright (c) Squirrel Chat et al., All rights reserved.
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this
 *    list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
var BARE_KEY = /^[a-z0-9-_]+$/i;
var HAS_WELLFORMED = !!"".isWellFormed;
function extendedTypeOf(obj) {
  let type = typeof obj;
  if (type === "object") {
    if (Array.isArray(obj))
      return "array";
    if (typeof obj.getUTCDate === "function" && obj instanceof Date)
      return "date";
    if (globalThis.Temporal) {
      if (obj.until) {
        if (obj instanceof Temporal.ZonedDateTime)
          return "temporal/tz+uc";
        if (obj instanceof Temporal.PlainDateTime || obj instanceof Temporal.PlainDate)
          return "temporal/uc";
        if (obj instanceof Temporal.PlainTime || obj instanceof Temporal.Instant)
          return "temporal";
        if (obj instanceof Temporal.PlainYearMonth)
          return "temporal/x";
      } else if (obj.toPlainDate && obj instanceof Temporal.PlainMonthDay || obj.negated && obj instanceof Temporal.Duration) {
        return "temporal/x";
      }
    }
  }
  return type;
}
function isArrayOfTables(obj) {
  for (let i2 = 0; i2 < obj.length; i2++) {
    if (extendedTypeOf(obj[i2]) !== "object")
      return false;
  }
  return obj.length != 0;
}
function formatWellFormedStringUnchecked(s) {
  return JSON.stringify(s).replaceAll("\x7F", "\\u007f");
}
function formatString(s) {
  return formatWellFormedStringUnchecked(HAS_WELLFORMED ? s.toWellFormed() : s);
}
function formatKey(s) {
  if (BARE_KEY.test(s))
    return s;
  if (HAS_WELLFORMED && !s.isWellFormed())
    throw new RangeError("key contains illegal lone surrogates");
  return formatWellFormedStringUnchecked(s);
}
function stringifyValue(val, type, depth, numberAsFloat, strictTemporal) {
  if (depth === 0) {
    throw new Error("Could not stringify the object: maximum object depth exceeded");
  }
  switch (type) {
    // @ts-expect-error -- intentional fallthrough case
    case "number":
      if (isNaN(val))
        return "nan";
      if (val === Infinity)
        return "inf";
      if (val === -Infinity)
        return "-inf";
      if (Number.isInteger(val) && (numberAsFloat || !Number.isSafeInteger(val)))
        return val.toFixed(1);
    case "bigint":
    case "boolean":
    case "temporal":
      return val.toString();
    case "string":
      return formatString(val);
    case "date":
      if (isNaN(val.getTime()))
        throw new TypeError("cannot serialize invalid date");
      return val.toISOString();
    case "object":
      return stringifyInlineTable(val, depth, numberAsFloat, strictTemporal);
    case "array":
      return stringifyArray(val, depth, numberAsFloat, strictTemporal);
    // @ts-expect-error -- intentional fallthrough case
    case "temporal/tz+uc":
      if (strictTemporal) {
        let tz = val.timeZoneId;
        let tzc = tz.charCodeAt(0);
        if (
          // Classic offset
          tzc !== 43 && tzc !== 45 && // Fast pre-check pass; see below for the actually accepted values
          (tzc !== 85 && tzc !== 71 && tzc !== 90 && tzc !== 69 || // UTC and its aliases; Temporal implementations don't all canonicalise unfortunately
          tz !== "UTC" && tz !== "UCT" && tz !== "Universal" && tz !== "Zulu" && // GMT is a TZ but it's for all intents and purposes equivalent to UTC. Safe to downgrade.
          !tz.startsWith("GMT") && tz !== "Greenwich" && // Etc/* are all safe to downgrade to offset (either UTC, GMT, or offset)
          !tz.startsWith("Etc/"))
        ) {
          throw new TypeError("Temporal objects with an IANA timezone are not allowed in Temporal strict mode");
        }
      }
    case "temporal/uc":
      if (strictTemporal && val.calendarId !== "iso8601")
        throw new TypeError("Temporal objects with a non-default calendar are not allowed in Temporal strict mode");
      return val.toString({
        calendarName: "never",
        timeZoneName: "never"
      });
    case "temporal/x":
      throw new TypeError("Unsupported " + val[Symbol.toStringTag]);
  }
}
function stringifyInlineTable(obj, depth, numberAsFloat, strictTemporal) {
  let keys = Object.keys(obj);
  if (keys.length === 0)
    return "{}";
  let res = "{ ";
  for (let i2 = 0; i2 < keys.length; i2++) {
    let k = keys[i2];
    if (i2)
      res += ", ";
    res += formatKey(k) + " = " + stringifyValue(obj[k], extendedTypeOf(obj[k]), depth - 1, numberAsFloat, strictTemporal);
  }
  return res + " }";
}
function stringifyArray(array, depth, numberAsFloat, strictTemporal) {
  if (array.length === 0)
    return "[]";
  let res = "[ ";
  for (let i2 = 0; i2 < array.length; i2++) {
    if (i2)
      res += ", ";
    if (array[i2] === null || array[i2] === void 0) {
      throw new TypeError("arrays cannot contain null or undefined values");
    }
    res += stringifyValue(array[i2], extendedTypeOf(array[i2]), depth - 1, numberAsFloat, strictTemporal);
  }
  return res + " ]";
}
function stringifyArrayTable(array, key, depth, numberAsFloat, strictTemporal) {
  if (depth === 0) {
    throw new Error("Could not stringify the object: maximum object depth exceeded");
  }
  let res = "";
  for (let i2 = 0; i2 < array.length; i2++) {
    res += `${res && "\n"}[[${key}]]
`;
    res += stringifyTable(0, array[i2], key, depth, numberAsFloat, strictTemporal);
  }
  return res;
}
function stringifyTable(tableKey, obj, prefix, depth, numberAsFloat, strictTemporal) {
  if (depth === 0) {
    throw new Error("Could not stringify the object: maximum object depth exceeded");
  }
  let preamble = "";
  let tables = "";
  let keys = Object.keys(obj);
  for (let i2 = 0; i2 < keys.length; i2++) {
    let k = keys[i2];
    if (obj[k] !== null && obj[k] !== void 0) {
      let type = extendedTypeOf(obj[k]);
      if (type === "symbol" || type === "function") {
        throw new TypeError(`cannot serialize values of type '${type}'`);
      }
      let key = formatKey(k);
      if (type === "array" && isArrayOfTables(obj[k])) {
        tables += (tables && "\n") + stringifyArrayTable(obj[k], prefix ? `${prefix}.${key}` : key, depth - 1, numberAsFloat, strictTemporal);
      } else if (type === "object") {
        let tblKey = prefix ? `${prefix}.${key}` : key;
        tables += (tables && "\n") + stringifyTable(tblKey, obj[k], tblKey, depth - 1, numberAsFloat, strictTemporal);
      } else {
        preamble += key;
        preamble += " = ";
        preamble += stringifyValue(obj[k], type, depth, numberAsFloat, strictTemporal);
        preamble += "\n";
      }
    }
  }
  if (tableKey && (preamble || !tables))
    preamble = preamble ? `[${tableKey}]
${preamble}` : `[${tableKey}]`;
  return preamble && tables ? `${preamble}
${tables}` : preamble || tables;
}
function stringify(obj, { maxDepth = 1e3, numbersAsFloat = false, strictTemporal = false } = {}) {
  if (extendedTypeOf(obj) !== "object") {
    throw new TypeError("stringify can only be called with an object");
  }
  let str = stringifyTable(0, obj, "", maxDepth, numbersAsFloat, strictTemporal);
  if (str[str.length - 1] !== "\n")
    return str + "\n";
  return str;
}

// node_modules/smol-toml/dist/index.js
/*!
 * Copyright (c) Squirrel Chat et al., All rights reserved.
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this
 *    list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

// src/core/nexhub-self-check.ts
async function exists(filePath) {
  try {
    await access4(filePath);
    return true;
  } catch {
    return false;
  }
}
async function runNexHubSelfCheck(input) {
  const checks = [];
  if (!input.config.configured) {
    checks.push({
      id: "nexhub-connection",
      category: "connection",
      label: "NexHub connection",
      status: "warn",
      detail: "Not configured yet. Configure Server URL and API key in Overview."
    });
  } else {
    checks.push({
      id: "nexhub-connection",
      category: "connection",
      label: "NexHub connection",
      status: "ok",
      detail: `Configured (${input.config.serverUrl ?? ""}, channel: ${input.config.channel}).`
    });
  }
  if (input.installedSkills.length === 0) {
    checks.push({
      id: "skills-empty",
      category: "skills",
      label: "Deployed skills",
      status: "ok",
      detail: "No locally tracked NexHub skill deployments yet."
    });
  } else {
    let missingPaths = 0;
    let firstMissing;
    for (const skill of input.installedSkills) {
      for (const deployedPath of Object.values(skill.targetPaths)) {
        if (!await exists(deployedPath)) {
          missingPaths++;
          firstMissing ??= deployedPath;
        }
      }
    }
    checks.push({
      id: "skills-integrity",
      category: "skills",
      label: "Deployed skills integrity",
      status: missingPaths > 0 ? "warn" : "ok",
      detail: missingPaths > 0 ? `${missingPaths} deployed skill path(s) missing on disk across ${input.installedSkills.length} recorded skill(s).` : `All ${input.installedSkills.length} recorded skill deployment(s) verified on disk.`,
      ...firstMissing ? { path: firstMissing } : {}
    });
  }
  const targetIds = /* @__PURE__ */ new Set([
    ...input.detectedTargets,
    ...input.config.defaultTargets
  ]);
  for (const targetId of [...targetIds].sort()) {
    const spec = resolveTargetMcpSpec(targetId);
    const def = getTargetDefinition(targetId);
    if (!spec || !def) {
      continue;
    }
    const mcpPath = join7(input.homeDir, ...spec.file);
    if (!await exists(mcpPath)) {
      continue;
    }
    try {
      const raw = await readFile7(mcpPath, "utf8");
      if (raw.trim()) {
        if (spec.format === "toml") {
          parse3(raw);
        } else {
          const parsed = parse2(raw);
          if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
            throw new Error("Root is not a JSON object");
          }
        }
      }
      checks.push({
        id: `mcp-${targetId}`,
        category: "mcp",
        label: `${def.label} MCP config`,
        status: "ok",
        detail: "Valid syntax and readable.",
        path: mcpPath
      });
    } catch (error2) {
      checks.push({
        id: `mcp-${targetId}`,
        category: "mcp",
        label: `${def.label} MCP config`,
        status: "error",
        detail: `Invalid MCP config syntax: ${error2 instanceof Error ? error2.message : String(error2)}`,
        path: mcpPath
      });
    }
  }
  if (!input.config.configured) {
    checks.push({
      id: "heartbeat",
      category: "heartbeat",
      label: "Environment heartbeat",
      status: "warn",
      detail: "Disabled until NexHub connection is configured."
    });
  } else if (!input.heartbeat.enabled) {
    checks.push({
      id: "heartbeat",
      category: "heartbeat",
      label: "Environment heartbeat",
      status: "warn",
      detail: "Disabled in Sync & Schedule settings."
    });
  } else if (input.heartbeat.lastError) {
    checks.push({
      id: "heartbeat",
      category: "heartbeat",
      label: "Environment heartbeat",
      status: "error",
      detail: `Last heartbeat failed: ${input.heartbeat.lastError}`
    });
  } else if (input.heartbeat.lastSentAt) {
    checks.push({
      id: "heartbeat",
      category: "heartbeat",
      label: "Environment heartbeat",
      status: "ok",
      detail: `Last sent at ${input.heartbeat.lastSentAt} (HTTP ${input.heartbeat.lastHttpStatus ?? 200}).`
    });
  } else {
    checks.push({
      id: "heartbeat",
      category: "heartbeat",
      label: "Environment heartbeat",
      status: "ok",
      detail: `Enabled (every ${input.heartbeat.intervalSec}s), awaiting first report.`
    });
  }
  checks.push({
    id: "model-service",
    category: "model",
    label: "Model service",
    status: input.modelService.configured ? "ok" : "warn",
    detail: input.modelService.configured ? `${input.modelService.model} (${input.modelService.protocol}) configured.` : "Not configured yet (optional)."
  });
  const missingKeyConns = input.sshState.connections.filter(
    (conn) => conn.keyPath && !conn.keyExists
  );
  if (missingKeyConns.length > 0) {
    checks.push({
      id: "ssh-keys",
      category: "ssh",
      label: "SSH key references",
      status: "error",
      detail: `${missingKeyConns.length} SSH connection(s) reference missing key files.`,
      path: missingKeyConns[0]?.keyPath ?? void 0
    });
  } else if (input.sshState.profiles.length > 0) {
    const configExists = await exists(input.sshState.configPath);
    checks.push({
      id: "ssh-mcp-toml",
      category: "ssh",
      label: "ssh-mcp profiles",
      status: configExists ? "ok" : "warn",
      detail: configExists ? `${input.sshState.profiles.length} verified profile(s) active.` : "Verified SSH connections exist, but ssh-mcp config.toml has not been written yet.",
      path: input.sshState.configPath
    });
  } else {
    checks.push({
      id: "ssh-mcp-toml",
      category: "ssh",
      label: "ssh-mcp profiles",
      status: "ok",
      detail: input.sshState.connections.length > 0 ? `${input.sshState.connections.length} saved SSH connection(s), none verified for ssh-mcp yet.` : "No SSH connections configured."
    });
  }
  let ok = 0;
  let warn = 0;
  let error = 0;
  for (const item of checks) {
    if (item.status === "ok") {
      ok++;
    } else if (item.status === "warn") {
      warn++;
    } else {
      error++;
    }
  }
  return {
    checkedAt: (/* @__PURE__ */ new Date()).toISOString(),
    summary: { ok, warn, error },
    checks
  };
}

// src/core/nexhub-ssh-service.ts
import { randomUUID as randomUUID3 } from "node:crypto";
import { readFile as readFile10 } from "node:fs/promises";
import { isAbsolute, join as join10, resolve as resolve2 } from "node:path";

// src/core/nexhub-ssh-helpers.ts
import { execFile as execFile3 } from "node:child_process";
import { createHash as createHash4, randomUUID as randomUUID2 } from "node:crypto";
import { access as access5, chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { platform as platform3, tmpdir } from "node:os";
import { join as join8 } from "node:path";
import { promisify as promisify3 } from "node:util";
var execFileAsync3 = promisify3(execFile3);
var MANAGED_PROFILE_MARKER = "# NEX managed profile";
var SSH_TEST_TIMEOUT_MS = 15e3;
async function sshFileExists(filePath) {
  try {
    await access5(filePath);
    return true;
  } catch {
    return false;
  }
}
function hasSshControlOrSpace(value) {
  for (let i2 = 0; i2 < value.length; i2++) {
    const code = value.charCodeAt(i2);
    if (code <= 32 || code === 127) {
      return true;
    }
  }
  return false;
}
function buildSshMcpProfileName(conn) {
  const label = (conn.name || conn.host || "server").trim().toLowerCase();
  const slug = label.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "server";
  const cleanId = conn.id.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const suffix = cleanId.slice(0, 12) || createHash4("sha256").update(`${conn.user}@${conn.host}:${conn.port}`, "utf8").digest("hex").slice(0, 12);
  return `nex-${slug.slice(0, 40)}-${suffix}`;
}
function upsertManagedSshMcpToml(originalText, entries) {
  const headerRegex = /^[ \t]*(\[\[[^\]\r\n]+\]\]|\[[^\]\r\n]+\])[ \t]*(?:#.*)?(?:\r?\n|$)/gm;
  const headers = [];
  let match;
  while ((match = headerRegex.exec(originalText)) !== null) {
    headers.push({
      start: match.index,
      header: match[1].trim(),
      endOfHeader: match.index + match[0].length
    });
  }
  const managedSpans = [];
  for (let i2 = 0; i2 < headers.length; i2++) {
    const current = headers[i2];
    if (current.header !== "[[profiles]]") {
      continue;
    }
    const end = i2 + 1 < headers.length ? headers[i2 + 1].start : originalText.length;
    const body = originalText.slice(current.endOfHeader, end);
    const nameMatch = /^[ \t]*name[ \t]*=[ \t]*"([^"]+)"/m.exec(body);
    const prevNewline = originalText.lastIndexOf("\n", Math.max(0, current.start - 1));
    const prevLineStart = prevNewline > 0 ? originalText.lastIndexOf("\n", prevNewline - 1) + 1 : 0;
    const prevLine = prevNewline !== -1 ? originalText.slice(prevLineStart, prevNewline).trim() : "";
    if (nameMatch?.[1]?.startsWith("nex-") && prevLine === MANAGED_PROFILE_MARKER) {
      managedSpans.push({ start: prevLineStart, end });
    }
  }
  let stripped = originalText;
  for (let i2 = managedSpans.length - 1; i2 >= 0; i2--) {
    const span = managedSpans[i2];
    stripped = `${stripped.slice(0, span.start)}${stripped.slice(span.end)}`;
  }
  const blocks = entries.map(
    (entry) => [
      MANAGED_PROFILE_MARKER,
      "[[profiles]]",
      `name = ${JSON.stringify(entry.profileName)}`,
      `host = ${JSON.stringify(entry.host)}`,
      `port = ${entry.port}`,
      `user = ${JSON.stringify(entry.user)}`,
      'auth = "key"',
      `keyRef = ${JSON.stringify(entry.keyPath)}`,
      'group = "prod"',
      'role = "admin"',
      ""
    ].join("\n")
  );
  const base = stripped.trimEnd();
  const combined = blocks.length > 0 ? `${base}${base ? "\n\n" : ""}${blocks.join("\n")}` : base;
  return {
    content: combined.trim() ? `${combined.trimEnd()}
` : "",
    profiles: entries.map((entry) => entry.profileName)
  };
}
async function tryOpenSshKeyAuth(conn, keyPath) {
  try {
    const { stdout } = await execFileAsync3(
      "ssh",
      [
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=8",
        "-o",
        "StrictHostKeyChecking=accept-new",
        "-o",
        "IdentitiesOnly=yes",
        "-i",
        keyPath,
        "-p",
        String(conn.port),
        `${conn.user}@${conn.host}`,
        "echo nex-ssh-ok"
      ],
      { timeout: SSH_TEST_TIMEOUT_MS, windowsHide: true }
    );
    return stdout.includes("nex-ssh-ok");
  } catch {
    return false;
  }
}
async function ensureManagedSshKeyPair(homeDir) {
  const sshDir = join8(homeDir, ".ssh");
  const privateKey = join8(sshDir, "nex_ed25519");
  const publicKey = `${privateKey}.pub`;
  if (await sshFileExists(privateKey) && await sshFileExists(publicKey)) {
    return { privateKey, publicKey };
  }
  await mkdir(sshDir, { recursive: true });
  await execFileAsync3(
    "ssh-keygen",
    ["-t", "ed25519", "-N", "", "-C", "nexorca-ssh-mcp", "-f", privateKey],
    { timeout: SSH_TEST_TIMEOUT_MS, windowsHide: true }
  );
  return { privateKey, publicKey };
}
async function deploySshPublicKeyWithPassword(conn, password, pubKeyContent) {
  const isWin = platform3() === "win32";
  const askPassPath = join8(
    tmpdir(),
    `nex-askpass-${randomUUID2().slice(0, 8)}${isWin ? ".cmd" : ".sh"}`
  );
  const tokenEnvName = "NEX_SSH_ASKPASS_SECRET";
  const scriptBody = isWin ? `@echo off\r
echo %${tokenEnvName}%\r
` : `#!/bin/sh
printf '%s\\n' "$${tokenEnvName}"
`;
  await writeFile(askPassPath, scriptBody, "utf8");
  if (!isWin) {
    await chmod(askPassPath, 448);
  }
  try {
    const pubKeyB64 = Buffer.from(pubKeyContent.trim(), "utf8").toString("base64");
    const remoteCmd = [
      "mkdir -p ~/.ssh && chmod 700 ~/.ssh",
      `KEY=$(printf '%s' '${pubKeyB64}' | base64 -d)`,
      "touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys",
      'grep -qxF "$KEY" ~/.ssh/authorized_keys || printf "%s\\n" "$KEY" >> ~/.ssh/authorized_keys',
      "echo nex-key-deployed"
    ].join(" && ");
    const { stdout } = await execFileAsync3(
      "ssh",
      [
        "-o",
        "PreferredAuthentications=password,keyboard-interactive",
        "-o",
        "PubkeyAuthentication=no",
        "-o",
        "NumberOfPasswordPrompts=1",
        "-o",
        "ConnectTimeout=10",
        "-o",
        "StrictHostKeyChecking=accept-new",
        "-p",
        String(conn.port),
        `${conn.user}@${conn.host}`,
        remoteCmd
      ],
      {
        timeout: SSH_TEST_TIMEOUT_MS,
        windowsHide: true,
        env: {
          ...process.env,
          DISPLAY: "none",
          SSH_ASKPASS: askPassPath,
          SSH_ASKPASS_REQUIRE: "force",
          [tokenEnvName]: password
        }
      }
    );
    if (!stdout.includes("nex-key-deployed")) {
      throw new Error("Remote server did not confirm authorized_keys update.");
    }
  } finally {
    await rm(askPassPath, { force: true }).catch(() => {
    });
  }
}

// src/core/nexhub-ssh-store.ts
import { chmod as chmod2, mkdir as mkdir3, readFile as readFile9, writeFile as writeFile3 } from "node:fs/promises";
import { platform as platform4 } from "node:os";
import { dirname as dirname3 } from "node:path";

// src/core/nexhub-mcp-deploy.ts
import { access as access6, mkdir as mkdir2, readFile as readFile8, writeFile as writeFile2 } from "node:fs/promises";
import { dirname as dirname2, join as join9 } from "node:path";
var MANAGED_MARKER = "__nex_managed__";
function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function materializeVariables(vars) {
  const out = {};
  let count = 0;
  for (const item of vars) {
    if (item.valueRedacted === true && item.value === "") {
      continue;
    }
    out[item.name] = item.value;
    count++;
  }
  return count > 0 ? out : void 0;
}
function toJsonMcpEntry(config, withMarker) {
  const marker = withMarker ? { [MANAGED_MARKER]: true } : {};
  if (config.transport.type === "stdio") {
    const env = materializeVariables(config.transport.env);
    return {
      command: config.transport.command,
      ...config.transport.args.length > 0 ? { args: [...config.transport.args] } : {},
      ...env ? { env } : {},
      ...marker
    };
  }
  const headers = materializeVariables(config.transport.headers);
  return {
    url: config.transport.url,
    ...headers ? { headers } : {},
    ...marker
  };
}
function toOpenCodeMcpEntry(config) {
  if (config.transport.type === "stdio") {
    const environment = materializeVariables(config.transport.env);
    return {
      type: "local",
      command: [config.transport.command, ...config.transport.args],
      ...environment ? { environment } : {},
      enabled: true,
      [MANAGED_MARKER]: true
    };
  }
  const headers = materializeVariables(config.transport.headers);
  return {
    type: "remote",
    url: config.transport.url,
    ...headers ? { headers } : {},
    enabled: true,
    [MANAGED_MARKER]: true
  };
}
function toCodexTomlEntry(config) {
  if (config.transport.type === "stdio") {
    const env = materializeVariables(config.transport.env);
    return {
      command: config.transport.command,
      ...config.transport.args.length > 0 ? { args: [...config.transport.args] } : {},
      ...env ? { env } : {}
    };
  }
  const headers = materializeVariables(config.transport.headers);
  return {
    url: config.transport.url,
    ...headers ? { http_headers: headers } : {}
  };
}
async function readFileOrEmpty(filePath) {
  try {
    return await readFile8(filePath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") {
      return "";
    }
    throw new Error(`Cannot read ${filePath}: ${String(error)}`);
  }
}
async function readJsonObjectOrEmpty(filePath) {
  const raw = await readFileOrEmpty(filePath);
  if (!raw.trim()) {
    return {};
  }
  const parsed = parse2(raw);
  if (!isPlainObject(parsed)) {
    throw new Error(`Existing MCP config at ${filePath} is not a JSON object.`);
  }
  return { ...parsed };
}
async function readSidecarManaged(sidecarPath) {
  const raw = await readFileOrEmpty(sidecarPath).catch(() => "");
  if (!raw.trim()) {
    return /* @__PURE__ */ new Set();
  }
  try {
    const parsed = JSON.parse(raw);
    if (isPlainObject(parsed) && Array.isArray(parsed.managed)) {
      return new Set(parsed.managed.filter((item) => typeof item === "string"));
    }
  } catch {
    return /* @__PURE__ */ new Set();
  }
  return /* @__PURE__ */ new Set();
}
async function writeSidecarManaged(sidecarPath, names) {
  await mkdir2(dirname2(sidecarPath), { recursive: true });
  const payload = JSON.stringify({ managed: [...names].sort() }, null, 2);
  await writeFile2(sidecarPath, `${payload}
`, "utf8");
}
async function resolveCodebuddyMcpPath(home) {
  const candidates = [
    join9(home, ".codebuddy", ".mcp.json"),
    join9(home, ".codebuddy", "mcp.json"),
    join9(home, ".codebuddy", ".codebuddy.json")
  ];
  for (const candidate of candidates) {
    try {
      await access6(candidate);
      return candidate;
    } catch {
      continue;
    }
  }
  return candidates[0];
}
async function deployMcpToTarget(input) {
  const { home, target, servers } = input;
  const dryRun = input.dryRun === true;
  const spec = resolveTargetMcpSpec(target);
  if (!spec) {
    return {
      target,
      configPath: "",
      written: [],
      removed: [],
      skippedReason: `Target ${target} does not declare a user-level MCP configuration file.`
    };
  }
  const enabledEntries = Object.entries(servers).filter(([, cfg]) => cfg.enabled !== false).sort(([left], [right]) => left.localeCompare(right));
  const enabledNames = new Set(enabledEntries.map(([name]) => name));
  const configPath = spec.format === "codebuddy" ? await resolveCodebuddyMcpPath(home) : join9(home, ...spec.file);
  if (spec.format === "toml") {
    const sidecarPath2 = join9(home, ...spec.sidecar ?? [".codex", "mcp_config.nex.json"]);
    const prevManaged2 = await readSidecarManaged(sidecarPath2);
    const rawToml = await readFileOrEmpty(configPath);
    const parsed = rawToml.trim() ? parse3(rawToml) : {};
    const existingMcp = isPlainObject(parsed.mcp_servers) ? { ...parsed.mcp_servers } : {};
    const written2 = [];
    const removed2 = [];
    const nextManaged2 = /* @__PURE__ */ new Set();
    for (const prevName of prevManaged2) {
      if (!enabledNames.has(prevName) && prevName in existingMcp) {
        delete existingMcp[prevName];
        removed2.push(prevName);
      }
    }
    for (const [name, config] of enabledEntries) {
      existingMcp[name] = toCodexTomlEntry(config);
      written2.push(name);
      nextManaged2.add(name);
    }
    if (!dryRun) {
      parsed.mcp_servers = existingMcp;
      await mkdir2(dirname2(configPath), { recursive: true });
      await writeFile2(configPath, `${stringify(parsed)}
`, "utf8");
      await writeSidecarManaged(sidecarPath2, [...nextManaged2]);
    }
    return { target, configPath, written: written2, removed: removed2 };
  }
  const rootObj = await readJsonObjectOrEmpty(configPath);
  const containerKey = spec.format === "opencode" ? "mcp" : "mcpServers";
  const existingMap = isPlainObject(rootObj[containerKey]) ? { ...rootObj[containerKey] } : {};
  const useSidecar = spec.format === "antigravity";
  const sidecarPath = useSidecar ? join9(home, ...spec.sidecar ?? [".gemini", "config", "mcp_config.nex.json"]) : null;
  const prevManaged = sidecarPath ? await readSidecarManaged(sidecarPath) : new Set(
    Object.entries(existingMap).filter(([, entry]) => isPlainObject(entry) && entry[MANAGED_MARKER] === true).map(([name]) => name)
  );
  const written = [];
  const removed = [];
  const nextManaged = /* @__PURE__ */ new Set();
  for (const prevName of prevManaged) {
    if (!enabledNames.has(prevName) && prevName in existingMap) {
      delete existingMap[prevName];
      removed.push(prevName);
    }
  }
  for (const [name, config] of enabledEntries) {
    existingMap[name] = spec.format === "opencode" ? toOpenCodeMcpEntry(config) : toJsonMcpEntry(config, !useSidecar);
    written.push(name);
    nextManaged.add(name);
  }
  if (!dryRun) {
    rootObj[containerKey] = existingMap;
    await mkdir2(dirname2(configPath), { recursive: true });
    await writeFile2(configPath, `${JSON.stringify(rootObj, null, 2)}
`, "utf8");
    if (sidecarPath) {
      await writeSidecarManaged(sidecarPath, [...nextManaged]);
    }
  }
  return { target, configPath, written, removed };
}
async function upsertSingleMcpServerToTarget(input) {
  const { home, target, name, server } = input;
  const spec = resolveTargetMcpSpec(target);
  if (!spec) {
    throw new Error(`Target ${target} does not declare a user-level MCP configuration file.`);
  }
  const configPath = spec.format === "codebuddy" ? await resolveCodebuddyMcpPath(home) : join9(home, ...spec.file);
  if (spec.format === "toml") {
    const rawToml = await readFileOrEmpty(configPath);
    const parsed = rawToml.trim() ? parse3(rawToml) : {};
    const existingMcp = isPlainObject(parsed.mcp_servers) ? { ...parsed.mcp_servers } : {};
    if (server) {
      existingMcp[name] = toCodexTomlEntry(server);
    } else {
      delete existingMcp[name];
    }
    parsed.mcp_servers = existingMcp;
    await mkdir2(dirname2(configPath), { recursive: true });
    await writeFile2(configPath, `${stringify(parsed)}
`, "utf8");
    return { target, configPath };
  }
  const rootObj = await readJsonObjectOrEmpty(configPath);
  const containerKey = spec.format === "opencode" ? "mcp" : "mcpServers";
  const existingMap = isPlainObject(rootObj[containerKey]) ? { ...rootObj[containerKey] } : {};
  const useSidecar = spec.format === "antigravity";
  if (server) {
    existingMap[name] = spec.format === "opencode" ? toOpenCodeMcpEntry(server) : toJsonMcpEntry(server, !useSidecar);
  } else {
    delete existingMap[name];
  }
  rootObj[containerKey] = existingMap;
  await mkdir2(dirname2(configPath), { recursive: true });
  await writeFile2(configPath, `${JSON.stringify(rootObj, null, 2)}
`, "utf8");
  return { target, configPath };
}

// src/core/nexhub-ssh-store.ts
var SSH_MCP_VERSION = "2.26.0";
var SSH_MCP_SERVER_NAME = "ssh-mcp";
async function readStoredSshState(state) {
  try {
    const parsed = await state.read(STATE_KEYS.sshConnections);
    if (!isRecord2(parsed) || !Array.isArray(parsed.connections)) {
      return { defaultId: null, connections: [] };
    }
    const connections = [];
    for (const item of parsed.connections) {
      if (!isRecord2(item) || typeof item.id !== "string" || typeof item.name !== "string" || typeof item.host !== "string" || typeof item.user !== "string" || typeof item.port !== "number") {
        continue;
      }
      connections.push({
        id: item.id,
        name: item.name,
        host: item.host,
        user: item.user,
        port: item.port,
        keyPath: typeof item.keyPath === "string" && item.keyPath ? item.keyPath : null,
        passwordRef: typeof item.passwordRef === "string" && item.passwordRef ? item.passwordRef : null,
        lastTestedAt: typeof item.lastTestedAt === "string" ? item.lastTestedAt : null,
        lastTestOk: typeof item.lastTestOk === "boolean" ? item.lastTestOk : null,
        updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : (/* @__PURE__ */ new Date()).toISOString()
      });
    }
    const defaultId = typeof parsed.defaultId === "string" && connections.some((conn) => conn.id === parsed.defaultId) ? parsed.defaultId : connections[0]?.id ?? null;
    return { defaultId, connections };
  } catch {
    return { defaultId: null, connections: [] };
  }
}
async function writeStoredSshState(store, state) {
  await store.write(STATE_KEYS.sshConnections, state);
}
async function writeSshMcpAndSyncTargets(input) {
  const original = await readFile9(input.configPath, "utf8").catch(() => "");
  const { content, profiles } = upsertManagedSshMcpToml(original, input.entries);
  await mkdir3(dirname3(input.configPath), { recursive: true });
  if (content || original) {
    await writeFile3(input.configPath, content, "utf8");
    if (platform4() !== "win32") {
      await chmod2(input.configPath, 384).catch(() => {
      });
    }
  }
  const written = await sshFileExists(input.configPath);
  const detected = await detectAvailableTargets(input.homeDir);
  const targetSet = /* @__PURE__ */ new Set([...detected, ...input.defaultTargets]);
  const mcpServer = profiles.length > 0 ? {
    enabled: true,
    transport: {
      type: "stdio",
      command: "npx",
      args: ["--yes", `ssh-mcp@${SSH_MCP_VERSION}`, `--config=${input.configPath}`],
      env: []
    }
  } : null;
  const targets = [];
  for (const target of [...targetSet].sort()) {
    if (!resolveTargetMcpSpec(target)) {
      continue;
    }
    try {
      const res = await upsertSingleMcpServerToTarget({
        home: input.homeDir,
        target,
        name: SSH_MCP_SERVER_NAME,
        server: mcpServer
      });
      targets.push({ target, ok: true, configPath: res.configPath });
    } catch (error) {
      targets.push({
        target,
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }
  return { configPath: input.configPath, written, profiles, targets };
}

// src/core/nexhub-ssh-service.ts
var NexHubSshService = class {
  state;
  vault;
  homeDir;
  configStore;
  constructor(options) {
    this.state = options.state;
    this.vault = options.vault;
    this.homeDir = options.homeDir;
    this.configStore = options.configStore;
  }
  getSshMcpConfigPath() {
    return join10(this.homeDir, ".config", "ssh-mcp", "config.toml");
  }
  resolveKeyPath(raw) {
    const trimmed = raw?.trim();
    if (!trimmed) {
      return null;
    }
    const expanded = trimmed.startsWith("~/") || trimmed.startsWith("~\\") ? join10(this.homeDir, trimmed.slice(2)) : trimmed;
    return isAbsolute(expanded) ? resolve2(expanded) : resolve2(this.homeDir, expanded);
  }
  async toPublic(conn, defaultId) {
    const resolvedKey = this.resolveKeyPath(conn.keyPath);
    const keyExists = resolvedKey ? await sshFileExists(resolvedKey) : false;
    return {
      id: conn.id,
      name: conn.name,
      host: conn.host,
      user: conn.user,
      port: conn.port,
      keyPath: resolvedKey,
      keyExists,
      hasPassword: Boolean(this.vault.read(conn.passwordRef)),
      isDefault: conn.id === defaultId,
      profileName: buildSshMcpProfileName(conn),
      lastTestedAt: conn.lastTestedAt,
      lastTestOk: conn.lastTestOk,
      updatedAt: conn.updatedAt
    };
  }
  async list() {
    const state = await readStoredSshState(this.state);
    const connections = await Promise.all(
      state.connections.map((conn) => this.toPublic(conn, state.defaultId))
    );
    const profiles = connections.filter((conn) => conn.keyExists && conn.keyPath).map((conn) => conn.profileName);
    return { connections, defaultId: state.defaultId, configPath: this.getSshMcpConfigPath(), profiles };
  }
  async syncMcpProfiles() {
    const state = await readStoredSshState(this.state);
    const configPath = this.getSshMcpConfigPath();
    const entries = [];
    for (const conn of state.connections) {
      const resolvedKey = this.resolveKeyPath(conn.keyPath);
      if (resolvedKey && await sshFileExists(resolvedKey)) {
        entries.push({
          profileName: buildSshMcpProfileName(conn),
          host: conn.host,
          port: conn.port,
          user: conn.user,
          keyPath: resolvedKey
        });
      }
    }
    const storedConfig = await this.configStore.get().catch(() => null);
    return writeSshMcpAndSyncTargets({
      homeDir: this.homeDir,
      configPath,
      defaultTargets: storedConfig?.defaultTargets ?? [],
      entries
    });
  }
  async save(input) {
    const name = input.name.trim();
    const host = input.host.trim();
    const user = input.user.trim();
    const port = Math.round(input.port);
    if (!name || !host || !user || hasSshControlOrSpace(host) || hasSshControlOrSpace(user)) {
      throw new Error("SSH name, host, and user must be non-empty without whitespace.");
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error("SSH port must be between 1 and 65535.");
    }
    const state = await readStoredSshState(this.state);
    const existing = input.id ? state.connections.find((item) => item.id === input.id) : void 0;
    const id = existing?.id ?? randomUUID3().slice(0, 12);
    const nextConn = {
      id,
      name,
      host,
      user,
      port,
      keyPath: input.keyPath !== void 0 ? this.resolveKeyPath(input.keyPath) : existing?.keyPath ?? null,
      passwordRef: input.password && input.password.length > 0 ? await this.vault.store(SECRET_NAMES.sshPassword(id), input.password) : existing?.passwordRef ?? null,
      lastTestedAt: existing?.lastTestedAt ?? null,
      lastTestOk: existing?.lastTestOk ?? null,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    const nextConnections = existing ? state.connections.map((item) => item.id === id ? nextConn : item) : [...state.connections, nextConn];
    const nextDefaultId = input.setDefault || !state.defaultId ? id : state.defaultId;
    await writeStoredSshState(this.state, { defaultId: nextDefaultId, connections: nextConnections });
    const mcpSync = await this.syncMcpProfiles();
    return { connection: await this.toPublic(nextConn, nextDefaultId), mcpSync };
  }
  async setDefault(id) {
    const state = await readStoredSshState(this.state);
    if (!state.connections.some((item) => item.id === id)) {
      throw new Error(`SSH connection ${id} was not found.`);
    }
    await writeStoredSshState(this.state, { defaultId: id, connections: state.connections });
    return this.list();
  }
  async remove(id) {
    const state = await readStoredSshState(this.state);
    const remaining = state.connections.filter((item) => item.id !== id);
    if (remaining.length === state.connections.length) {
      throw new Error(`SSH connection ${id} was not found.`);
    }
    const nextDefaultId = state.defaultId === id ? remaining[0]?.id ?? null : state.defaultId;
    await this.vault.remove(SECRET_NAMES.sshPassword(id)).catch(() => void 0);
    await writeStoredSshState(this.state, { defaultId: nextDefaultId, connections: remaining });
    const mcpSync = await this.syncMcpProfiles();
    return { deletedId: id, defaultId: nextDefaultId, mcpSync };
  }
  async testConnection(id) {
    const startedAt = Date.now();
    const testedAt = (/* @__PURE__ */ new Date()).toISOString();
    const state = await readStoredSshState(this.state);
    const conn = state.connections.find((item) => item.id === id);
    if (!conn) {
      throw new Error(`SSH connection ${id} was not found.`);
    }
    const errors = [];
    let keyPath = this.resolveKeyPath(conn.keyPath);
    let keyVerified = false;
    let keyDeployed = false;
    let connected = false;
    const candidates = [
      ...keyPath ? [keyPath] : [],
      join10(this.homeDir, ".ssh", "nex_ed25519"),
      join10(this.homeDir, ".ssh", "id_ed25519"),
      join10(this.homeDir, ".ssh", "id_rsa")
    ];
    for (const candidate of candidates) {
      if (await sshFileExists(candidate) && await tryOpenSshKeyAuth(conn, candidate)) {
        keyPath = candidate;
        keyVerified = true;
        connected = true;
        break;
      }
    }
    if (!keyVerified) {
      const password = await this.vault.read(conn.passwordRef);
      if (!password) {
        errors.push("Passwordless key login failed and no password is saved.");
      } else {
        try {
          const pair = await ensureManagedSshKeyPair(this.homeDir);
          const pubText = await readFile10(pair.publicKey, "utf8");
          await deploySshPublicKeyWithPassword(conn, password, pubText);
          connected = true;
          keyDeployed = true;
          if (await tryOpenSshKeyAuth(conn, pair.privateKey)) {
            keyPath = pair.privateKey;
            keyVerified = true;
          } else {
            errors.push("Public key appended, but key-based SSH verification still failed.");
          }
        } catch (error) {
          errors.push(error instanceof Error ? error.message : String(error));
        }
      }
    }
    const updatedConn = {
      ...conn,
      keyPath: keyVerified ? keyPath : conn.keyPath,
      lastTestedAt: testedAt,
      lastTestOk: keyVerified,
      updatedAt: testedAt
    };
    await writeStoredSshState(this.state, {
      defaultId: state.defaultId,
      connections: state.connections.map((item) => item.id === id ? updatedConn : item)
    });
    let mcpSync;
    if (keyVerified) {
      mcpSync = await this.syncMcpProfiles();
      for (const target of mcpSync.targets) {
        if (!target.ok && target.error) {
          errors.push(`${target.target}: ${target.error}`);
        }
      }
    }
    const message = keyVerified ? keyDeployed ? "Password login succeeded, SSH key deployed & verified, and ssh-mcp profiles refreshed." : "Passwordless SSH key verified and ssh-mcp profiles refreshed." : connected ? "Password login succeeded, but passwordless key verification did not complete." : "SSH connection test failed.";
    return {
      connectionId: id,
      connected,
      keyVerified,
      keyDeployed,
      keyPath: keyVerified ? keyPath : conn.keyPath,
      durationMs: Date.now() - startedAt,
      testedAt,
      message,
      ...mcpSync ? { mcpSync } : {},
      errors
    };
  }
};

// src/core/nexhub-skills.ts
import { mkdir as mkdir5, rm as rm3, writeFile as writeFile5 } from "node:fs/promises";
import { homedir as homedir3 } from "node:os";
import { join as join12 } from "node:path";

// src/core/nexhub-archive.ts
import { createHash as createHash5, randomBytes } from "node:crypto";
import { mkdir as mkdir4, rename, rm as rm2, writeFile as writeFile4 } from "node:fs/promises";
import { basename as basename3, dirname as dirname4, join as join11, resolve as resolve3 } from "node:path";
import { gunzipSync } from "node:zlib";

// node_modules/fflate/esm/index.mjs
import { createRequire } from "module";
var require2 = createRequire("/");
var _a;
var Worker;
var isMarkedAsUntransferable;
try {
  _a = require2("worker_threads"), Worker = _a.Worker, isMarkedAsUntransferable = _a.isMarkedAsUntransferable;
} catch (e) {
}
var u8 = Uint8Array;
var u16 = Uint16Array;
var i32 = Int32Array;
var fleb = new u8([
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  1,
  1,
  1,
  1,
  2,
  2,
  2,
  2,
  3,
  3,
  3,
  3,
  4,
  4,
  4,
  4,
  5,
  5,
  5,
  5,
  0,
  /* unused */
  0,
  0,
  /* impossible */
  0
]);
var fdeb = new u8([
  0,
  0,
  0,
  0,
  1,
  1,
  2,
  2,
  3,
  3,
  4,
  4,
  5,
  5,
  6,
  6,
  7,
  7,
  8,
  8,
  9,
  9,
  10,
  10,
  11,
  11,
  12,
  12,
  13,
  13,
  /* unused */
  0,
  0
]);
var clim = new u8([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);
var freb = function(eb, start) {
  var b = new u16(31);
  for (var i2 = 0; i2 < 31; ++i2) {
    b[i2] = start += 1 << eb[i2 - 1];
  }
  var r = new i32(b[30]);
  for (var i2 = 1; i2 < 30; ++i2) {
    for (var j = b[i2]; j < b[i2 + 1]; ++j) {
      r[j] = j - b[i2] << 5 | i2;
    }
  }
  return { b, r };
};
var _a = freb(fleb, 2);
var fl = _a.b;
var revfl = _a.r;
fl[28] = 258, revfl[258] = 28;
var _b = freb(fdeb, 0);
var fd = _b.b;
var revfd = _b.r;
var rev = new u16(32768);
for (i = 0; i < 32768; ++i) {
  x = (i & 43690) >> 1 | (i & 21845) << 1;
  x = (x & 52428) >> 2 | (x & 13107) << 2;
  x = (x & 61680) >> 4 | (x & 3855) << 4;
  rev[i] = ((x & 65280) >> 8 | (x & 255) << 8) >> 1;
}
var x;
var i;
var hMap = (function(cd, mb, r) {
  var s = cd.length;
  var i2 = 0;
  var l = new u16(mb);
  for (; i2 < s; ++i2) {
    if (cd[i2])
      ++l[cd[i2] - 1];
  }
  var le = new u16(mb);
  for (i2 = 1; i2 < mb; ++i2) {
    le[i2] = le[i2 - 1] + l[i2 - 1] << 1;
  }
  var co;
  if (r) {
    co = new u16(1 << mb);
    var rvb = 15 - mb;
    for (i2 = 0; i2 < s; ++i2) {
      if (cd[i2]) {
        var sv = i2 << 4 | cd[i2];
        var r_1 = mb - cd[i2];
        var v = le[cd[i2] - 1]++ << r_1;
        for (var m = v | (1 << r_1) - 1; v <= m; ++v) {
          co[rev[v] >> rvb] = sv;
        }
      }
    }
  } else {
    co = new u16(s);
    for (i2 = 0; i2 < s; ++i2) {
      if (cd[i2]) {
        co[i2] = rev[le[cd[i2] - 1]++] >> 15 - cd[i2];
      }
    }
  }
  return co;
});
var flt = new u8(288);
for (i = 0; i < 144; ++i)
  flt[i] = 8;
var i;
for (i = 144; i < 256; ++i)
  flt[i] = 9;
var i;
for (i = 256; i < 280; ++i)
  flt[i] = 7;
var i;
for (i = 280; i < 288; ++i)
  flt[i] = 8;
var i;
var fdt = new u8(32);
for (i = 0; i < 32; ++i)
  fdt[i] = 5;
var i;
var flrm = /* @__PURE__ */ hMap(flt, 9, 1);
var fdrm = /* @__PURE__ */ hMap(fdt, 5, 1);
var max = function(a) {
  var m = a[0];
  for (var i2 = 1; i2 < a.length; ++i2) {
    if (a[i2] > m)
      m = a[i2];
  }
  return m;
};
var bits = function(d, p, m) {
  var o = p / 8 | 0;
  return (d[o] | d[o + 1] << 8) >> (p & 7) & m;
};
var bits16 = function(d, p) {
  var o = p / 8 | 0;
  return (d[o] | d[o + 1] << 8 | d[o + 2] << 16) >> (p & 7);
};
var shft = function(p) {
  return (p + 7) / 8 | 0;
};
var slc = function(v, s, e) {
  if (s == null || s < 0)
    s = 0;
  if (e == null || e > v.length)
    e = v.length;
  return new u8(v.subarray(s, e));
};
var ec = [
  "unexpected EOF",
  "invalid block type",
  "invalid length/literal",
  "invalid distance",
  "stream finished",
  "no stream handler",
  ,
  // determined by compression function
  "no callback",
  "invalid UTF-8 data",
  "invalid extra field",
  "date not in range 1980-2099",
  "filename too long",
  "stream finishing",
  "invalid zip data",
  // determined by unknown compression method
  "comment too long"
];
var err = function(ind, msg, nt) {
  var e = new Error(msg || ec[ind]);
  e.code = ind;
  if (Error.captureStackTrace)
    Error.captureStackTrace(e, err);
  if (!nt)
    throw e;
  return e;
};
var inflt = function(dat, st, buf, dict) {
  var sl = dat.length, dl = dict ? dict.length : 0, tbts = sl * 8;
  var noBuf = !buf, fst = st.i;
  var resize = noBuf || fst != 2;
  var final = st.f || 0, pos = st.p || 0, bt = st.b || 0, lm = st.l, dm = st.d, lbt = st.m, dbt = st.n;
  if (!sl || final && !lm)
    return noBuf ? new u8(0) : buf.subarray(0, st.b || 0);
  if (noBuf)
    buf = new u8(sl * 3);
  var cbuf = function(l2) {
    var bl = buf.length;
    if (l2 > bl) {
      var nbuf = new u8(Math.max(bl * 2, l2));
      nbuf.set(buf);
      buf = nbuf;
    }
  };
  do {
    if (!lm) {
      final = bits(dat, pos, 1);
      var type = bits(dat, pos + 1, 3);
      pos += 3;
      if (!type) {
        var s = shft(pos) + 4, l = dat[s - 4] | dat[s - 3] << 8, t = s + l;
        if (t > sl) {
          if (fst)
            err(0);
          break;
        }
        if (resize)
          cbuf(bt + l);
        buf.set(dat.subarray(s, Math.min(t, s + buf.length - bt)), bt);
        st.b = bt += l, st.p = pos = t * 8, st.f = final;
        continue;
      } else if (type == 1)
        lm = flrm, dm = fdrm, lbt = 9, dbt = 5;
      else if (type == 2) {
        var hLit = bits(dat, pos, 31) + 257, hcLen = bits(dat, pos + 10, 15) + 4;
        var tl = hLit + bits(dat, pos + 5, 31) + 1;
        pos += 14;
        var ldt = new u8(tl);
        var clt = new u8(19);
        for (var i2 = 0; i2 < hcLen; ++i2) {
          clt[clim[i2]] = bits(dat, pos + i2 * 3, 7);
        }
        pos += hcLen * 3;
        var clb = max(clt), clbmsk = (1 << clb) - 1;
        var clm = hMap(clt, clb, 1);
        for (var i2 = 0; i2 < tl; ) {
          var r = clm[bits(dat, pos, clbmsk)];
          pos += r & 15;
          var s = r >> 4;
          if (s < 16) {
            ldt[i2++] = s;
          } else {
            var c = 0, n = 0;
            if (s == 16)
              n = 3 + bits(dat, pos, 3), pos += 2, c = ldt[i2 - 1];
            else if (s == 17)
              n = 3 + bits(dat, pos, 7), pos += 3;
            else if (s == 18)
              n = 11 + bits(dat, pos, 127), pos += 7;
            while (n--)
              ldt[i2++] = c;
          }
        }
        var lt = ldt.subarray(0, hLit), dt = ldt.subarray(hLit);
        lbt = max(lt);
        dbt = max(dt);
        lm = hMap(lt, lbt, 1);
        dm = hMap(dt, dbt, 1);
      } else
        err(1);
      if (pos > tbts) {
        if (fst)
          err(0);
        break;
      }
    }
    if (resize)
      cbuf(bt + 131072);
    var lms = (1 << lbt) - 1, dms = (1 << dbt) - 1;
    var lpos = pos;
    for (; ; lpos = pos) {
      var c = lm[bits16(dat, pos) & lms], sym = c >> 4;
      pos += c & 15;
      if (pos > tbts) {
        if (fst)
          err(0);
        break;
      }
      if (!c)
        err(2);
      if (sym < 256)
        buf[bt++] = sym;
      else if (sym == 256) {
        lpos = pos, lm = null;
        break;
      } else {
        var add = sym - 254;
        if (sym > 264) {
          var i2 = sym - 257, b = fleb[i2];
          add = bits(dat, pos, (1 << b) - 1) + fl[i2];
          pos += b;
        }
        var d = dm[bits16(dat, pos) & dms], dsym = d >> 4;
        if (!d)
          err(3);
        pos += d & 15;
        var dt = fd[dsym];
        if (dsym > 3) {
          var b = fdeb[dsym];
          dt += bits16(dat, pos) & (1 << b) - 1, pos += b;
        }
        if (pos > tbts) {
          if (fst)
            err(0);
          break;
        }
        if (resize)
          cbuf(bt + 131072);
        var end = bt + add;
        if (bt < dt) {
          var shift = dl - dt, dend = Math.min(dt, end);
          if (shift + bt < 0)
            err(3);
          for (; bt < dend; ++bt)
            buf[bt] = dict[shift + bt];
        }
        for (; bt < end; ++bt)
          buf[bt] = buf[bt - dt];
      }
    }
    st.l = lm, st.p = lpos, st.b = bt, st.f = final;
    if (lm)
      final = 1, st.m = lbt, st.d = dm, st.n = dbt;
  } while (!final && (resize || bt < buf.length));
  return bt != buf.length && noBuf ? slc(buf, 0, bt) : buf.subarray(0, bt);
};
var et = /* @__PURE__ */ new u8(0);
var b2 = function(d, b) {
  return d[b] | d[b + 1] << 8;
};
var b4 = function(d, b) {
  return (d[b] | d[b + 1] << 8 | d[b + 2] << 16 | d[b + 3] << 24) >>> 0;
};
var b8 = function(d, b) {
  return b4(d, b) + b4(d, b + 4) * 4294967296;
};
function inflateSync(data, opts) {
  return inflt(data, { i: 2 }, opts && opts.out, opts && opts.dictionary);
}
var td = typeof TextDecoder != "undefined" && /* @__PURE__ */ new TextDecoder();
var tds = 0;
try {
  td.decode(et, { stream: true });
  tds = 1;
} catch (e) {
}
var dutf8 = function(d) {
  for (var r = "", i2 = 0; ; ) {
    var c = d[i2++];
    var eb = (c > 127) + (c > 223) + (c > 239);
    if (i2 + eb > d.length)
      return { s: r, r: slc(d, i2 - 1) };
    if (!eb)
      r += String.fromCharCode(c);
    else if (eb == 3) {
      c = ((c & 15) << 18 | (d[i2++] & 63) << 12 | (d[i2++] & 63) << 6 | d[i2++] & 63) - 65536, r += String.fromCharCode(55296 | c >> 10, 56320 | c & 1023);
    } else if (eb & 1)
      r += String.fromCharCode((c & 31) << 6 | d[i2++] & 63);
    else
      r += String.fromCharCode((c & 15) << 12 | (d[i2++] & 63) << 6 | d[i2++] & 63);
  }
};
function strFromU8(dat, latin1) {
  if (latin1) {
    var r = "";
    for (var i2 = 0; i2 < dat.length; i2 += 16384)
      r += String.fromCharCode.apply(null, dat.subarray(i2, i2 + 16384));
    return r;
  } else if (td) {
    return td.decode(dat);
  } else {
    var _a2 = dutf8(dat), s = _a2.s, r = _a2.r;
    if (r.length)
      err(8);
    return s;
  }
}
var slzh = function(d, b) {
  return b + 30 + b2(d, b + 26) + b2(d, b + 28);
};
var dzs = function(d, u, c) {
  return u ? strFromU8(d) : c ? c(d) : strFromU8(d, true);
};
var rzd = function(e) {
  return new Date((e >> 25) + 1980, (e >> 21 & 15) - 1, e >> 16 & 31, e >> 11 & 31, e >> 5 & 63, (e & 31) << 1);
};
var zh = function(d, b, c) {
  var fnl = b2(d, b + 28), efl = b2(d, b + 30), fn = dzs(d.subarray(b + 46, b + 46 + fnl), b2(d, b + 8) & 2048, c), es = b + 46 + fnl;
  var _a2 = z64hs(d, es, efl, b4(d, b + 20), b4(d, b + 24), b4(d, b + 42)), sc = _a2[0], su = _a2[1], off = _a2[2];
  return [b2(d, b + 10), rzd(b4(d, b + 12)), sc, su, fn, es + efl + b2(d, b + 32), b4(d, b + 38), off];
};
var z64hs = function(d, b, l, sc, su, off) {
  var nsc = sc == 4294967295, nsu = su == 4294967295, noff = off == 4294967295, e = b + l;
  var nf = nsc + nsu + noff;
  if (nf) {
    for (; b + 4 < e; b += 4 + b2(d, b + 2)) {
      if (b2(d, b) == 1) {
        return [
          nsc ? b8(d, b + 4 + 8 * nsu) : sc,
          nsu ? b8(d, b + 4) : su,
          noff ? b8(d, b + 4 + 8 * (nsu + nsc)) : off,
          1
        ];
      }
    }
  }
  return [sc, su, off, 0];
};
function unzipSync(data, opts) {
  var files = /* @__PURE__ */ Object.create(null);
  var l = data.length;
  var e = l - 22;
  for (; b4(data, e) != 101010256; --e) {
    if (e < 0 || l - e > 65558)
      err(13);
  }
  ;
  var c = b2(data, e + 8);
  var o = b4(data, e + 16);
  if (b4(data, e - 20) == 117853008) {
    var ze = b8(data, e - 12);
    if (b4(data, ze) == 101075792) {
      c = b4(data, ze + 32);
      o = b8(data, ze + 48);
    }
  }
  if (!c)
    return files;
  var fltr = opts && opts.filter;
  var fnd = opts && opts.filenameDecoder;
  for (var i2 = 0; i2 < c; ++i2) {
    var _a2 = zh(data, o, fnd), c_1 = _a2[0], mtm = _a2[1], sc = _a2[2], su = _a2[3], fn = _a2[4], no = _a2[5], ea = _a2[6], off = _a2[7], b = slzh(data, off);
    o = no;
    if (o > l || b + sc > l || c_1 == 8 && su > sc * 1032)
      err(13);
    if (!fltr || fltr({
      name: fn,
      compression: c_1,
      mtime: mtm,
      attrs: ea,
      size: sc,
      originalSize: su
    })) {
      if (!c_1)
        files[fn] = slc(data, b, b + sc);
      else if (c_1 == 8)
        files[fn] = inflateSync(data.subarray(b, b + sc), { out: new u8(su) });
      else
        err(14, "unknown compression type " + c_1);
    }
  }
  return files;
}

// src/core/nexhub-archive.ts
var MAX_ARCHIVE_FILES = 2e3;
var MAX_ARCHIVE_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
function isGzipBytes(bytes) {
  return bytes.length >= 2 && bytes[0] === 31 && bytes[1] === 139;
}
function isZipBytes(bytes) {
  return bytes.length >= 4 && bytes[0] === 80 && bytes[1] === 75;
}
function isTarHeader(bytes) {
  if (bytes.length < 512) {
    return false;
  }
  const magic = Buffer.from(bytes.subarray(257, 263)).toString("ascii");
  return magic.startsWith("ustar");
}
function sanitizeArchivePath(rawPath) {
  const normalized = rawPath.replaceAll("\\", "/").replace(/^\.\/+/, "").replace(/^\/+/, "");
  if (!normalized || normalized.endsWith("/")) {
    return null;
  }
  const segments = normalized.split("/").filter((seg) => seg.length > 0 && seg !== ".");
  if (segments.length === 0) {
    return null;
  }
  for (const segment of segments) {
    if (segment === ".." || segment.includes("\0")) {
      throw new Error(`Unsafe archive entry path rejected: ${rawPath}`);
    }
  }
  if (segments[0] === "__MACOSX" || segments.at(-1)?.startsWith("._")) {
    return null;
  }
  return segments.join("/");
}
function stripSingleRootDirectory(entries) {
  if (entries.length === 0) {
    return [];
  }
  const firstSegments = /* @__PURE__ */ new Set();
  for (const entry of entries) {
    const slashIdx = entry.relativePath.indexOf("/");
    if (slashIdx <= 0) {
      return [...entries];
    }
    firstSegments.add(entry.relativePath.slice(0, slashIdx));
  }
  if (firstSegments.size !== 1) {
    return [...entries];
  }
  const [root] = firstSegments;
  const prefix = `${root}/`;
  return entries.map((entry) => ({
    relativePath: entry.relativePath.slice(prefix.length),
    content: entry.content
  })).filter((entry) => entry.relativePath.length > 0);
}
function readNullTerminatedString(buf, start, len) {
  let end = start;
  const max2 = Math.min(buf.length, start + len);
  while (end < max2 && buf[end] !== 0) {
    end++;
  }
  return Buffer.from(buf.subarray(start, end)).toString("utf8");
}
function parseTarOctal(buf, start, len) {
  if (buf[start] === 128) {
    let val = 0;
    for (let i2 = start + 1; i2 < start + len; i2++) {
      val = val * 256 + (buf[i2] ?? 0);
    }
    return val;
  }
  const str = readNullTerminatedString(buf, start, len).trim();
  if (!str) {
    return 0;
  }
  const parsed = Number.parseInt(str, 8);
  return Number.isFinite(parsed) ? parsed : 0;
}
function parsePaxPath(payload) {
  const text = Buffer.from(payload).toString("utf8");
  let idx = 0;
  while (idx < text.length) {
    const space = text.indexOf(" ", idx);
    if (space === -1) {
      break;
    }
    const len = Number.parseInt(text.slice(idx, space), 10);
    if (!Number.isFinite(len) || len <= 0) {
      break;
    }
    const record = text.slice(space + 1, idx + len).replace(/\n$/, "");
    if (record.startsWith("path=")) {
      return record.slice(5);
    }
    idx += len;
  }
  return null;
}
function extractTarBuffer(tarBytes) {
  const entries = [];
  let offset = 0;
  let totalBytes = 0;
  let nextLongName = null;
  let nextPaxPath = null;
  while (offset + 512 <= tarBytes.length) {
    const header = tarBytes.subarray(offset, offset + 512);
    let allZero = true;
    for (let i2 = 0; i2 < 512; i2++) {
      if (header[i2] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) {
      break;
    }
    const nameField = readNullTerminatedString(header, 0, 100);
    const prefixField = readNullTerminatedString(header, 345, 155);
    const size = parseTarOctal(header, 124, 12);
    const typeFlag = String.fromCharCode(header[156] ?? 0);
    offset += 512;
    const dataEnd = offset + size;
    if (dataEnd > tarBytes.length) {
      throw new Error("Truncated tar archive payload");
    }
    const payload = tarBytes.subarray(offset, dataEnd);
    offset += Math.ceil(size / 512) * 512;
    if (typeFlag === "L") {
      nextLongName = readNullTerminatedString(payload, 0, payload.length);
      continue;
    }
    if (typeFlag === "x") {
      nextPaxPath = parsePaxPath(payload);
      continue;
    }
    if (typeFlag === "g" || typeFlag === "5") {
      nextLongName = null;
      nextPaxPath = null;
      continue;
    }
    if (typeFlag === "1" || typeFlag === "2") {
      throw new Error("Archive symlinks and hardlinks are not allowed");
    }
    if (typeFlag !== "0" && typeFlag !== "\0") {
      nextLongName = null;
      nextPaxPath = null;
      continue;
    }
    const rawPath = nextPaxPath ?? nextLongName ?? (prefixField ? `${prefixField}/${nameField}` : nameField);
    nextLongName = null;
    nextPaxPath = null;
    const safeRel = sanitizeArchivePath(rawPath);
    if (!safeRel) {
      continue;
    }
    if (entries.length >= MAX_ARCHIVE_FILES) {
      throw new Error(`Archive exceeds maximum file count (${MAX_ARCHIVE_FILES})`);
    }
    totalBytes += payload.byteLength;
    if (totalBytes > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
      throw new Error("Archive exceeds maximum uncompressed size limit");
    }
    entries.push({ relativePath: safeRel, content: new Uint8Array(payload) });
  }
  return stripSingleRootDirectory(entries);
}
function extractZipBuffer(zipBytes) {
  const unpacked = unzipSync(zipBytes);
  const entries = [];
  let totalBytes = 0;
  for (const [rawName, content] of Object.entries(unpacked)) {
    const safeRel = sanitizeArchivePath(rawName);
    if (!safeRel) {
      continue;
    }
    if (entries.length >= MAX_ARCHIVE_FILES) {
      throw new Error(`Archive exceeds maximum file count (${MAX_ARCHIVE_FILES})`);
    }
    totalBytes += content.byteLength;
    if (totalBytes > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
      throw new Error("Archive exceeds maximum uncompressed size limit");
    }
    entries.push({ relativePath: safeRel, content });
  }
  return stripSingleRootDirectory(entries);
}
function sha256Hex(bytes) {
  return createHash5("sha256").update(bytes).digest("hex");
}
function extractSkillArchiveEntries(bytes, options) {
  if (options?.expectedSha256) {
    const actual = sha256Hex(bytes);
    if (actual.toLowerCase() !== options.expectedSha256.trim().toLowerCase()) {
      throw new Error(`Archive SHA-256 mismatch: expected ${options.expectedSha256}, got ${actual}`);
    }
  }
  if (isZipBytes(bytes)) {
    return extractZipBuffer(bytes);
  }
  if (isGzipBytes(bytes)) {
    const inflated = gunzipSync(bytes);
    if (isTarHeader(inflated)) {
      return extractTarBuffer(inflated);
    }
    const fallback2 = sanitizeArchivePath(options?.fallbackFileName ?? "SKILL.md") ?? "SKILL.md";
    return [{ relativePath: fallback2, content: new Uint8Array(inflated) }];
  }
  if (isTarHeader(bytes)) {
    return extractTarBuffer(bytes);
  }
  const fallback = sanitizeArchivePath(options?.fallbackFileName ?? "SKILL.md") ?? "SKILL.md";
  return [{ relativePath: fallback, content: bytes }];
}
async function writeEntriesAtomically(destinationDir, entries) {
  if (entries.length === 0) {
    throw new Error("Archive contained no extractable files");
  }
  const parentDir = dirname4(destinationDir);
  const baseName = basename3(destinationDir);
  const suffix = randomBytes(4).toString("hex");
  const stagingDir = join11(parentDir, `.nexhub-stage-${baseName}-${suffix}`);
  const backupDir = join11(parentDir, `.nexhub-backup-${baseName}-${suffix}`);
  await mkdir4(stagingDir, { recursive: true });
  try {
    const resolvedStaging = resolve3(stagingDir);
    for (const entry of entries) {
      const targetPath = resolve3(stagingDir, entry.relativePath);
      if (!targetPath.startsWith(resolvedStaging)) {
        throw new Error(`Refused to write outside staging dir: ${entry.relativePath}`);
      }
      await mkdir4(dirname4(targetPath), { recursive: true });
      await writeFile4(targetPath, entry.content);
    }
    let backedUp = false;
    try {
      await rename(destinationDir, backupDir);
      backedUp = true;
    } catch {
      backedUp = false;
    }
    try {
      await rename(stagingDir, destinationDir);
    } catch (error) {
      if (backedUp) {
        await rename(backupDir, destinationDir).catch(() => {
        });
      }
      throw error;
    }
    if (backedUp) {
      await rm2(backupDir, { recursive: true, force: true }).catch(() => {
      });
    }
  } catch (error) {
    await rm2(stagingDir, { recursive: true, force: true }).catch(() => {
    });
    throw error;
  }
}

// src/core/nexhub-skills.ts
var NexHubSkills = class {
  homeDir;
  catalog;
  configStore;
  readMcpServers;
  constructor(options) {
    this.homeDir = options.homeDir ?? homedir3();
    this.catalog = options.catalog;
    this.configStore = options.configStore;
    this.readMcpServers = options.readMcpServers ?? (async () => ({}));
  }
  async resolveTargets(requested) {
    const parsedRequested = parseTargetList(requested);
    if (parsedRequested.length > 0) {
      return parsedRequested;
    }
    const stored = await this.configStore.get();
    if (stored && stored.defaultTargets.length > 0) {
      return [...stored.defaultTargets];
    }
    const detected = await detectAvailableTargets(this.homeDir);
    return detected.length > 0 ? detected : ["claude"];
  }
  async findCatalogSkill(idOrName) {
    const cat = await this.catalog.catalog();
    const all = [...cat.official, ...cat.custom];
    const found = all.find((item) => item.id === idOrName) ?? all.find((item) => item.name === idOrName);
    if (!found) {
      throw new Error(`Skill "${idOrName}" was not found in NexHub catalog.`);
    }
    return found;
  }
  async installSkill(input) {
    const item = await this.findCatalogSkill(input.skill);
    const targets = await this.resolveTargets(input.targets);
    const dirName = resolveSkillDirectoryName(item.id, item.name);
    const deployedPaths = {};
    if (input.dryRun) {
      for (const target of targets) {
        deployedPaths[target] = join12(resolveTargetSkillsDir(this.homeDir, target), dirName);
      }
      return {
        action: "install",
        skill: item.id,
        version: item.version,
        targets,
        dryRun: true,
        deployedPaths,
        deployment: null
      };
    }
    const payload = item.source === "custom" ? await this.catalog.downloadCustomSkill(item.id) : await this.catalog.downloadOfficialSkill(item.id);
    const entries = extractSkillArchiveEntries(payload.bytes, {
      fallbackFileName: payload.fileName,
      expectedSha256: item.sha256
    });
    for (const target of targets) {
      const destDir = join12(resolveTargetSkillsDir(this.homeDir, target), dirName);
      await writeEntriesAtomically(destDir, entries);
      deployedPaths[target] = destDir;
    }
    const deployment = await this.catalog.recordInstalled({
      id: item.id,
      name: item.name,
      version: item.version,
      source: item.source,
      installedAt: (/* @__PURE__ */ new Date()).toISOString(),
      targets,
      targetPaths: deployedPaths,
      sha256: sha256Hex(payload.bytes)
    });
    return {
      action: "install",
      skill: item.id,
      version: item.version,
      targets,
      dryRun: false,
      deployedPaths,
      deployment
    };
  }
  async removeSkill(input) {
    const existing = await this.catalog.getInstalled(input.skill);
    const requestedTargets = parseTargetList(input.targets);
    const targets = requestedTargets.length > 0 ? requestedTargets : existing ? [...existing.targets] : await this.resolveTargets();
    const dirName = resolveSkillDirectoryName(existing?.id ?? input.skill, existing?.name);
    const removedPaths = [];
    for (const target of targets) {
      const destPath = existing?.targetPaths[target] ?? join12(resolveTargetSkillsDir(this.homeDir, target), dirName);
      if (!input.dryRun) {
        await rm3(destPath, { recursive: true, force: true });
      }
      removedPaths.push(destPath);
    }
    if (!input.dryRun && existing) {
      await this.catalog.removeInstalled(existing.id, targets);
    }
    return {
      action: "remove",
      skill: existing?.id ?? input.skill,
      targets,
      dryRun: input.dryRun === true,
      removedPaths
    };
  }
  async deployPlatformAssets(input) {
    const resolveDir = input.kind === "rules" ? resolveTargetRulesDir : resolveTargetAgentsDir;
    const byPlatform = /* @__PURE__ */ new Map();
    const deployed = [];
    const skipped = [];
    for (const target of input.targets) {
      if (!resolveDir(this.homeDir, target)) {
        skipped.push(target);
        continue;
      }
      const platform5 = getTargetAssetPlatform(target);
      byPlatform.set(platform5, [...byPlatform.get(platform5) ?? [], target]);
    }
    for (const [platform5, platformTargets] of byPlatform) {
      try {
        const list = input.kind === "rules" ? await this.catalog.officialRules(platform5) : await this.catalog.officialAgents(platform5);
        for (const item of list.filter((entry) => entry.enabled)) {
          try {
            const dirName = resolveSkillDirectoryName(item.id, item.name);
            if (!input.dryRun) {
              const payload = input.kind === "rules" ? await this.catalog.downloadOfficialRule(platform5, item.id) : await this.catalog.downloadOfficialAgent(platform5, item.id);
              const entries = extractSkillArchiveEntries(payload.bytes, {
                fallbackFileName: item.fileName || payload.fileName
              });
              for (const target of platformTargets) {
                const baseDir = resolveDir(this.homeDir, target);
                if (!baseDir) {
                  continue;
                }
                if (entries.length === 1 && item.id.startsWith("file-")) {
                  await mkdir5(baseDir, { recursive: true });
                  await writeFile5(join12(baseDir, entries[0].relativePath), entries[0].content);
                } else {
                  await writeEntriesAtomically(join12(baseDir, dirName), entries);
                }
              }
            }
            deployed.push(`${platform5}:${item.name}`);
          } catch (error) {
            input.errors.push(
              `${input.kind} ${item.name}: ${error instanceof Error ? error.message : String(error)}`
            );
          }
        }
      } catch (error) {
        input.errors.push(
          `${input.kind}(${platform5}): ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
    return { deployed, skipped };
  }
  async deployAssets(input) {
    const kinds = input.kinds.length > 0 ? input.kinds : ["skills"];
    const targets = await this.resolveTargets(input.targets);
    const dryRun = input.dryRun === true;
    const errors = [];
    const skillsInstalled = [];
    const skillsSkipped = [];
    const mcpOutcomes = [];
    if (kinds.includes("skills")) {
      try {
        const cat = await this.catalog.catalog();
        for (const item of cat.official) {
          try {
            await this.installSkill({ skill: item.id, targets, dryRun });
            skillsInstalled.push(item.name);
          } catch (error) {
            errors.push(
              `skill ${item.name}: ${error instanceof Error ? error.message : String(error)}`
            );
          }
        }
      } catch (error) {
        errors.push(`skills catalog: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const rulesRes = kinds.includes("rules") ? await this.deployPlatformAssets({ kind: "rules", targets, dryRun, errors }) : { deployed: [], skipped: [] };
    const agentsRes = kinds.includes("agents") ? await this.deployPlatformAssets({ kind: "agents", targets, dryRun, errors }) : { deployed: [], skipped: [] };
    const rulesDeployed = rulesRes.deployed;
    const rulesSkipped = rulesRes.skipped;
    const agentsDeployed = agentsRes.deployed;
    const agentsSkipped = agentsRes.skipped;
    if (kinds.includes("mcp")) {
      const servers = await this.readMcpServers();
      for (const target of targets) {
        try {
          const outcome = await deployMcpToTarget({
            home: this.homeDir,
            target,
            servers,
            dryRun
          });
          mcpOutcomes.push(outcome);
        } catch (error) {
          errors.push(`mcp(${target}): ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
    return {
      action: "deploy-assets",
      kinds: [...kinds],
      targets,
      dryRun,
      skills: { installed: skillsInstalled, skipped: skillsSkipped },
      rules: { deployed: rulesDeployed, skipped: rulesSkipped },
      agents: { deployed: agentsDeployed, skipped: agentsSkipped },
      mcp: mcpOutcomes,
      errors
    };
  }
};

// src/core/nexhub-sync.ts
import { access as access7 } from "node:fs/promises";

// src/core/nexhub-sync-artifacts.ts
import { readFile as readFile11 } from "node:fs/promises";
async function syncProjectArtifacts(input) {
  const counters = {
    scanned: 0,
    pending: 0,
    skippedSynced: 0,
    failed: 0,
    uploaded: 0
  };
  let stateDirty = false;
  for (const project of input.projects) {
    const slug = project.slug?.trim() || await resolveProjectSlug(project.path);
    const artifacts = await collectWorkspaceArtifacts(project.path, slug);
    for (const artifact of artifacts) {
      if (input.cutoffMs !== null && artifact.mtimeMs < input.cutoffMs) {
        continue;
      }
      counters.scanned++;
      const rawBytes = await readFile11(artifact.filePath).catch(() => null);
      if (!rawBytes) {
        counters.failed++;
        continue;
      }
      const encoded = encodeNexHubBinaryPayload(new Uint8Array(rawBytes));
      const cached = input.syncState[artifact.storyName];
      if (cached && cached.rawMd5 === encoded.rawMd5) {
        counters.skippedSynced++;
        continue;
      }
      const remoteMd5 = await fetchRemoteMd5(
        input.fetchFn,
        input.serverUrl,
        input.token,
        artifact.storyName
      );
      if (remoteMd5 !== null && (remoteMd5 === encoded.encodedMd5 || remoteMd5 === encoded.rawMd5)) {
        input.syncState[artifact.storyName] = {
          rawMd5: encoded.rawMd5,
          encodedMd5: encoded.encodedMd5,
          uploadedAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        stateDirty = true;
        counters.skippedSynced++;
        continue;
      }
      counters.pending++;
      if (input.dryRun) {
        continue;
      }
      try {
        const form = buildNexHubUploadFormData({
          storyName: artifact.storyName,
          encoded,
          lastModifiedMs: artifact.mtimeMs,
          source: "nex"
        });
        await uploadNexHubMultipart(input.fetchFn, input.serverUrl, input.token, form);
        counters.uploaded++;
        input.syncState[artifact.storyName] = {
          rawMd5: encoded.rawMd5,
          encodedMd5: encoded.encodedMd5,
          uploadedAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        stateDirty = true;
      } catch (error) {
        counters.failed++;
        input.errors.push(
          `${artifact.storyName}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
  }
  return { counters, stateDirty };
}

// src/core/nexhub-sync-sessions.ts
async function syncScannedSessions(input) {
  const counters = {
    scanned: 0,
    pending: 0,
    skippedSynced: 0,
    skippedUnregistered: 0,
    failed: 0,
    uploaded: 0
  };
  const tokenRows = [];
  const touchedProjects = /* @__PURE__ */ new Set();
  let skillHitsReported = 0;
  let stateDirty = false;
  for (const session of input.sessions) {
    if (session.messageCount <= 0) {
      continue;
    }
    const updatedMs = Date.parse(session.updatedAt ?? session.modifiedAt ?? "");
    if (input.cutoffMs !== null && Number.isFinite(updatedMs) && updatedMs < input.cutoffMs) {
      continue;
    }
    const owner = await findRegisteredProjectOwner({
      cwd: session.cwd,
      registeredProjects: input.registeredProjects,
      driveMap: input.driveMap
    });
    if (!owner) {
      counters.skippedUnregistered++;
      continue;
    }
    const rawTranscriptText = await input.readTranscript(session);
    if (rawTranscriptText === null) {
      counters.failed++;
      input.errors.push(
        `${sessionStoryName(session, owner.slug)}: the transcript cannot be exported by this Orca`
      );
      continue;
    }
    const serialized = serializeNexHubSessionToJsonl({
      session,
      slug: owner.slug,
      sanitize: input.sanitize,
      rawTranscriptText,
      knownSkillNames: input.knownSkillNames
    });
    counters.scanned++;
    touchedProjects.add(owner.slug);
    if (input.reportTokens && serialized.lastModifiedMs >= input.backfillCutoffMs) {
      const tokenProvider = mapSourceToTokenProvider(serialized.source);
      if (tokenProvider !== null && serialized.tokenUsage.totalTokens > 0) {
        tokenRows.push({
          provider: tokenProvider,
          external_session_id: session.sessionId.slice(0, 128),
          stat_date: formatStatDateShanghai(serialized.lastModifiedMs),
          model: serialized.tokenUsage.model.slice(0, 128),
          input_tokens: serialized.tokenUsage.inputTokens,
          output_tokens: serialized.tokenUsage.outputTokens,
          cache_read_tokens: serialized.tokenUsage.cacheReadTokens,
          cache_creation_tokens: serialized.tokenUsage.cacheCreationTokens,
          total_tokens: serialized.tokenUsage.totalTokens,
          is_estimated: serialized.tokenUsage.isEstimated ? 1 : 0,
          started_at: serialized.startedAt,
          ended_at: serialized.updatedAt
        });
      }
    }
    const encoded = encodeNexHubBinaryPayload(serialized.rawBytes);
    const cached = input.syncState[serialized.storyName];
    if (cached && cached.rawMd5 === encoded.rawMd5) {
      counters.skippedSynced++;
      continue;
    }
    const remoteMd5 = await fetchRemoteMd5(
      input.fetchFn,
      input.serverUrl,
      input.token,
      serialized.storyName
    );
    if (remoteMd5 !== null && (remoteMd5 === encoded.encodedMd5 || remoteMd5 === encoded.rawMd5)) {
      input.syncState[serialized.storyName] = {
        rawMd5: encoded.rawMd5,
        encodedMd5: encoded.encodedMd5,
        uploadedAt: (/* @__PURE__ */ new Date()).toISOString(),
        sourceVersion: session.sourceVersion ?? void 0
      };
      stateDirty = true;
      counters.skippedSynced++;
      continue;
    }
    counters.pending++;
    if (input.dryRun) {
      continue;
    }
    try {
      const form = buildNexHubUploadFormData({
        storyName: serialized.storyName,
        encoded,
        lastModifiedMs: serialized.lastModifiedMs,
        source: serialized.source,
        externalSessionId: session.sessionId,
        tokenUsage: serialized.tokenUsage,
        skillHits: serialized.skillHits
      });
      await uploadNexHubMultipart(input.fetchFn, input.serverUrl, input.token, form);
      counters.uploaded++;
      skillHitsReported += serialized.skillHits.reduce((acc, item) => acc + item.use_count, 0);
      input.syncState[serialized.storyName] = {
        rawMd5: encoded.rawMd5,
        encodedMd5: encoded.encodedMd5,
        uploadedAt: (/* @__PURE__ */ new Date()).toISOString(),
        sourceVersion: session.sourceVersion ?? void 0
      };
      stateDirty = true;
    } catch (error) {
      counters.failed++;
      input.errors.push(
        `${serialized.storyName}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  return { counters, tokenRows, touchedProjects, skillHitsReported, stateDirty };
}

// src/core/nexhub-sync.ts
var MAX_LOG_LINES = 200;
var TOKEN_USAGE_BACKFILL_DAYS = 7;
var NexHubSync = class {
  state;
  configStore;
  catalog;
  projectRegistry;
  listProjectsFn;
  scanSessionsFn;
  fetchFn;
  autoSyncTimer = null;
  syncInFlight = false;
  heartbeat = null;
  lastUpload = null;
  logLines = [];
  constructor(options) {
    this.state = options.state;
    this.configStore = options.configStore;
    this.catalog = options.catalog;
    this.projectRegistry = options.projectRegistry;
    this.listProjectsFn = options.listProjects;
    this.scanSessionsFn = options.scanSessions;
    this.fetchFn = options.fetchFn ?? fetch;
  }
  appendLog(line) {
    this.logLines.push(`[${(/* @__PURE__ */ new Date()).toISOString()}] ${line}`);
    if (this.logLines.length > MAX_LOG_LINES) {
      this.logLines.splice(0, this.logLines.length - MAX_LOG_LINES);
    }
  }
  async listProjects() {
    const [projects, registeredProjects, driveMap] = await Promise.all([
      this.listProjectsFn(),
      this.projectRegistry.list().catch(() => []),
      this.projectRegistry.getDriveMap().catch(() => void 0)
    ]);
    const summaries = [];
    for (const project of projects) {
      summaries.push({
        projectId: project.projectId,
        title: project.title,
        path: project.path,
        slug: await resolveProjectSlug(project.path, registeredProjects, driveMap),
        available: await pathExists2(project.path)
      });
    }
    return summaries;
  }
  async sync(options = {}) {
    const dryRun = options.dryRun === true;
    const includeArtifacts = options.includeArtifacts === true;
    const nowMillis = Date.now();
    const cutoffMs = options.sinceDays !== void 0 && options.sinceDays > 0 ? nowMillis - options.sinceDays * 864e5 : null;
    const stored = await this.configStore.get();
    const sanitize = options.sanitize ?? stored?.sanitizeSessions ?? true;
    const reportTokens = options.reportTokens ?? stored?.reportTokenUsage ?? true;
    const { serverUrl, token } = await this.configStore.requireConnection();
    const installedSkills = await this.catalog.installed().catch(() => []);
    const knownSkillNames = new Set(installedSkills.map((item) => item.name));
    const [registeredProjects, driveMap, scan, syncState] = await Promise.all([
      this.projectRegistry.list(),
      this.projectRegistry.getDriveMap(),
      this.scanSessionsFn(),
      readSyncState(this.state)
    ]);
    const errors = [];
    const backfillCutoffMs = nowMillis - (TOKEN_USAGE_BACKFILL_DAYS - 1) * 864e5;
    let sessionRes;
    if (scan.supported) {
      sessionRes = await syncScannedSessions({
        fetchFn: this.fetchFn,
        serverUrl,
        token,
        sessions: scan.sessions,
        readTranscript: scan.readTranscript,
        registeredProjects,
        driveMap,
        cutoffMs,
        backfillCutoffMs,
        sanitize,
        reportTokens,
        dryRun,
        knownSkillNames,
        syncState,
        errors
      });
    } else {
      errors.push(`Sessions were not synced: ${scan.reason ?? "this Orca cannot export sessions"}`);
      sessionRes = {
        counters: {
          scanned: 0,
          pending: 0,
          skippedSynced: 0,
          skippedUnregistered: 0,
          failed: 0,
          uploaded: 0
        },
        tokenRows: [],
        touchedProjects: /* @__PURE__ */ new Set(),
        skillHitsReported: 0,
        stateDirty: false
      };
    }
    let stateDirty = sessionRes.stateDirty;
    let art = {
      scanned: 0,
      pending: 0,
      skippedSynced: 0,
      failed: 0,
      uploaded: 0
    };
    if (includeArtifacts) {
      const artifactRes = await syncProjectArtifacts({
        fetchFn: this.fetchFn,
        serverUrl,
        token,
        projects: registeredProjects.filter((project) => project.available),
        cutoffMs,
        dryRun,
        syncState,
        errors
      });
      art = artifactRes.counters;
      stateDirty = stateDirty || artifactRes.stateDirty;
    }
    const tokenUsage = !dryRun && reportTokens && sessionRes.tokenRows.length > 0 ? await reportTokenUsageBatch(this.fetchFn, serverUrl, token, sessionRes.tokenRows) : { attempted: sessionRes.tokenRows.length, accepted: 0, updated: 0, rejected: 0 };
    if (stateDirty && !dryRun) {
      try {
        await writeSyncState(this.state, syncState);
      } catch (error) {
        errors.push(
          `Upload results could not be saved: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
    const sess = sessionRes.counters;
    if (!dryRun) {
      this.lastUpload = {
        at: (/* @__PURE__ */ new Date()).toISOString(),
        uploaded: sess.uploaded + art.uploaded,
        projects: sessionRes.touchedProjects.size,
        errors: errors.length,
        skippedSynced: sess.skippedSynced + art.skippedSynced
      };
      this.appendLog(
        `sync done: uploaded=${sess.uploaded}+${art.uploaded} skipped=${sess.skippedSynced}+${art.skippedSynced} tokens=${tokenUsage.accepted}/${tokenUsage.attempted} errors=${errors.length}`
      );
    }
    return {
      action: "sync",
      mode: "standalone",
      dryRun,
      sanitized: sanitize,
      sessions: sess,
      artifacts: art,
      skillHitsReported: sessionRes.skillHitsReported,
      tokenUsage,
      errors
    };
  }
  async autoSyncStatus() {
    const stored = await this.configStore.get().catch(() => null);
    return {
      running: this.autoSyncTimer !== null,
      mode: "standalone",
      uploadEnabled: stored?.autoSyncEnabled ?? false,
      intervalSec: stored?.autoSyncIntervalSec ?? DEFAULT_AUTO_SYNC_INTERVAL_SEC,
      heartbeat: this.heartbeat,
      lastUpload: this.lastUpload
    };
  }
  runAutoSyncTick() {
    this.heartbeat = (/* @__PURE__ */ new Date()).toISOString();
    if (this.syncInFlight) {
      return;
    }
    this.syncInFlight = true;
    void this.sync({ includeArtifacts: true }).catch((error) => {
      this.appendLog(`auto-sync error: ${error instanceof Error ? error.message : String(error)}`);
    }).finally(() => {
      this.syncInFlight = false;
    });
  }
  async startAutoSync() {
    await this.configStore.requireConnection();
    await this.configStore.updateSettings({ autoSyncEnabled: true });
    if (this.autoSyncTimer) {
      clearInterval(this.autoSyncTimer);
      this.autoSyncTimer = null;
    }
    const stored = await this.configStore.get();
    const intervalSec = stored?.autoSyncIntervalSec ?? DEFAULT_AUTO_SYNC_INTERVAL_SEC;
    this.appendLog(`auto-sync started (interval=${intervalSec}s)`);
    this.autoSyncTimer = setInterval(() => this.runAutoSyncTick(), intervalSec * 1e3);
    this.runAutoSyncTick();
    return this.autoSyncStatus();
  }
  async stopAutoSync() {
    if (this.autoSyncTimer) {
      clearInterval(this.autoSyncTimer);
      this.autoSyncTimer = null;
      this.appendLog("auto-sync stopped");
    }
    await this.configStore.updateSettings({ autoSyncEnabled: false }).catch(() => {
    });
    return this.autoSyncStatus();
  }
  async autoSyncAction(action) {
    return action === "stop" ? this.stopAutoSync() : this.startAutoSync();
  }
  async startIfEnabled() {
    const stored = await this.configStore.get().catch(() => null);
    if (!stored?.autoSyncEnabled) {
      return;
    }
    await this.startAutoSync().catch((error) => {
      this.appendLog(
        `startup auto-sync skipped: ${error instanceof Error ? error.message : String(error)}`
      );
    });
  }
  autoSyncLog(lines = 50) {
    const count = Math.max(1, Math.min(MAX_LOG_LINES, Math.round(lines)));
    return this.logLines.slice(-count).join("\n");
  }
  async rescheduleIfRunning() {
    if (!this.autoSyncTimer) {
      return;
    }
    const stored = await this.configStore.get().catch(() => null);
    const intervalSec = stored?.autoSyncIntervalSec ?? DEFAULT_AUTO_SYNC_INTERVAL_SEC;
    clearInterval(this.autoSyncTimer);
    this.autoSyncTimer = setInterval(() => this.runAutoSyncTick(), intervalSec * 1e3);
    this.appendLog(`auto-sync rescheduled (interval=${intervalSec}s)`);
  }
  dispose() {
    if (this.autoSyncTimer) {
      clearInterval(this.autoSyncTimer);
      this.autoSyncTimer = null;
    }
  }
};
async function pathExists2(path) {
  try {
    await access7(path);
    return true;
  } catch {
    return false;
  }
}

// src/core/nexhub-service.ts
var NEXHUB_WORKBENCH_METHODS = [
  "status",
  "saveConfig",
  "updateSettings",
  "importLegacyConfig",
  "clearConfig",
  "catalog",
  "installedSkills",
  "installSkill",
  "removeSkill",
  "deployAssets",
  "sync",
  "autoSyncStatus",
  "autoSyncAction",
  "autoSyncLog",
  "sendHeartbeat",
  "selfCheck",
  "history",
  "localRecords",
  "registeredProjects",
  "registerProject",
  "unregisterProject",
  "modelGet",
  "modelSave",
  "modelClear",
  "modelTest",
  "sshList",
  "sshSave",
  "sshDelete",
  "sshSetDefault",
  "sshTest",
  "sshSyncMcp",
  "migrationStatus",
  "runMigration"
];
async function instanceId(state) {
  const stored = await state.read(STATE_KEYS.instance);
  if (stored && /^[0-9a-f]{16}$/.test(stored.id)) {
    return stored.id;
  }
  const created = { id: randomBytes2(8).toString("hex") };
  await state.write(STATE_KEYS.instance, created);
  return created.id;
}
async function createNexHubService(options) {
  const homeDir = options.homeDir ?? homedir4();
  const state = options.state;
  const host = options.host;
  const configStore = new NexHubConfigStore(state, options.vault, {
    homeDir,
    nexHomeDir: options.nexHomeDir,
    fetchFn: options.fetchFn
  });
  const catalog = new NexHubCatalog(state, { configStore, fetchFn: options.fetchFn });
  const skills = new NexHubSkills({
    homeDir,
    catalog,
    configStore,
    readMcpServers: options.readMcpServers
  });
  const projectRegistry = new NexHubProjectRegistry({ state, homeDir });
  const syncService = new NexHubSync({
    state,
    configStore,
    catalog,
    projectRegistry,
    listProjects: options.listProjects,
    scanSessions: options.scanSessions,
    fetchFn: options.fetchFn
  });
  const history = new NexHubExecutionHistory(state);
  const heartbeat = new NexHubHeartbeatService({
    instanceId: await instanceId(state),
    appVersion: options.appVersion,
    configStore,
    getAutoSyncStatus: () => syncService.autoSyncStatus(),
    fetchFn: options.fetchFn
  });
  const modelService = new NexHubModelService(state, options.vault, { fetchFn: options.fetchFn });
  const sshService = new NexHubSshService({
    state,
    vault: options.vault,
    homeDir,
    configStore
  });
  async function tracked(operation, fn, describe) {
    const startedAtMs = Date.now();
    try {
      const result = await fn();
      const info = describe(result);
      await history.append({
        operation,
        status: info.status,
        startedAtMs,
        summary: info.summary,
        ...info.error ? { error: info.error } : {}
      });
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await history.append({
        operation,
        status: "failed",
        startedAtMs,
        summary: `${operation} failed`,
        error: message
      });
      throw error;
    }
  }
  const status = async () => {
    const [
      config,
      detectedTargets,
      installed,
      projects,
      registeredProjects,
      autoSync,
      hbStatus,
      model,
      ssh
    ] = await Promise.all([
      configStore.publicInfo(),
      detectAvailableTargets(homeDir),
      catalog.installed().catch(() => []),
      syncService.listProjects().catch(() => []),
      projectRegistry.list().catch(() => []),
      syncService.autoSyncStatus(),
      heartbeat.status(),
      modelService.get(),
      sshService.list()
    ]);
    const detectedSet = new Set(detectedTargets);
    const defaultSsh = ssh.connections.find((conn) => conn.id === ssh.defaultId);
    return {
      mode: "standalone",
      config,
      availableTargets: NEXHUB_TARGET_DEFINITIONS.map((def) => ({
        id: def.id,
        label: def.label,
        detected: detectedSet.has(def.id)
      })),
      detectedTargets,
      installedCount: installed.length,
      projects,
      registeredProjects,
      autoSync,
      heartbeat: hbStatus,
      modelService: model,
      sshSummary: {
        count: ssh.connections.length,
        verifiedCount: ssh.profiles.length,
        defaultName: defaultSsh?.name ?? null
      }
    };
  };
  return {
    environment: async () => ({
      hostApi: { ...options.hostApiVersion },
      canExportSessions: host.has("agent.exportSession"),
      canReadHostMcp: host.has("mcp.listServers") && host.has("mcp.exportServers"),
      secretsProtection: host.has("secrets.protection") ? (await host.call("secrets.protection")).status : "unavailable"
    }),
    summary: async () => {
      const [config, autoSync, hbStatus] = await Promise.all([
        configStore.publicInfo(),
        syncService.autoSyncStatus(),
        heartbeat.status()
      ]);
      return {
        configured: config.configured,
        serverHost: config.serverUrl ? new URL(config.serverUrl).host : null,
        autoSyncRunning: autoSync.running,
        heartbeatError: hbStatus.lastError
      };
    },
    status,
    saveConfig: (input) => tracked(
      "config.save",
      async () => {
        const saved = await configStore.save(input);
        await heartbeat.reschedule();
        return saved;
      },
      (saved) => ({
        status: "success",
        summary: `Connected to ${saved.serverUrl ?? ""} (${saved.channel})`
      })
    ),
    updateSettings: async (input) => {
      const updated = await configStore.updateSettings(input);
      if (input.autoSyncIntervalSec !== void 0) {
        await syncService.rescheduleIfRunning();
      }
      if (input.envHeartbeatEnabled !== void 0 || input.envHeartbeatIntervalSec !== void 0) {
        await heartbeat.reschedule();
      }
      return updated;
    },
    importLegacyConfig: () => tracked(
      "config.importLegacy",
      async () => {
        const saved = await configStore.importLegacy();
        await heartbeat.reschedule();
        return saved;
      },
      (saved) => ({
        status: "success",
        summary: `Imported ~/.nex credentials (${saved.serverUrl ?? ""})`
      })
    ),
    clearConfig: async () => {
      heartbeat.stop();
      await syncService.stopAutoSync().catch(() => {
      });
      await configStore.clear();
      await history.append({
        operation: "config.clear",
        status: "success",
        startedAtMs: Date.now(),
        summary: "Disconnected from NexHub"
      });
    },
    catalog: () => catalog.catalog(),
    installedSkills: () => catalog.installed(),
    installSkill: (input) => tracked(
      "skill.install",
      () => skills.installSkill(input),
      (res) => ({
        status: "success",
        summary: `Installed ${res.skill}@${res.version} to ${res.targets.join(", ") || "none"}`
      })
    ),
    removeSkill: (input) => tracked(
      "skill.remove",
      () => skills.removeSkill(input),
      (res) => ({
        status: "success",
        summary: `Removed ${res.skill} (${res.removedPaths.length} path(s))`
      })
    ),
    deployAssets: (input) => tracked(
      "assets.deploy",
      () => skills.deployAssets(input),
      (res) => ({
        status: res.errors.length > 0 ? "partial" : "success",
        summary: `Synced [${res.kinds.join(", ")}] to ${res.targets.join(", ")} (skills=${res.skills.installed.length}, rules=${res.rules.deployed.length}, agents=${res.agents.deployed.length}, mcp=${res.mcp.length})`,
        ...res.errors.length > 0 ? { error: res.errors.join("; ") } : {}
      })
    ),
    sync: (opts) => tracked(
      opts?.dryRun ? "sync.preview" : "sync.run",
      () => syncService.sync(opts),
      (res) => ({
        status: res.errors.length > 0 ? "partial" : "success",
        summary: `Sessions ${res.sessions.uploaded}/${res.sessions.scanned} uploaded (${res.sessions.skippedSynced} synced, ${res.sessions.skippedUnregistered} unregistered), Artifacts ${res.artifacts.uploaded}/${res.artifacts.scanned}, Tokens ${res.tokenUsage.accepted}/${res.tokenUsage.attempted}`,
        ...res.errors.length > 0 ? { error: res.errors.slice(0, 3).join("; ") } : {}
      })
    ),
    autoSyncStatus: () => syncService.autoSyncStatus(),
    autoSyncAction: (action) => tracked(
      `autoSync.${action}`,
      () => syncService.autoSyncAction(action),
      (res) => ({
        status: "success",
        summary: res.running ? `Auto-sync running (every ${res.intervalSec}s)` : "Auto-sync stopped"
      })
    ),
    autoSyncLog: async (lines) => syncService.autoSyncLog(lines),
    sendHeartbeat: () => tracked(
      "heartbeat.send",
      () => heartbeat.sendNow(true),
      (res) => ({
        status: res.lastError ? "failed" : "success",
        summary: res.lastError ? `Heartbeat failed (${res.lastHttpStatus ?? 0})` : `Heartbeat accepted (HTTP ${res.lastHttpStatus ?? 200}, ${res.detectedClients.length} client(s))`,
        ...res.lastError ? { error: res.lastError } : {}
      })
    ),
    selfCheck: () => tracked(
      "diagnostics.selfCheck",
      async () => {
        const [config, installedSkills, detectedTargets, hbStatus, model, sshState] = await Promise.all([
          configStore.publicInfo(),
          catalog.installed().catch(() => []),
          detectAvailableTargets(homeDir),
          heartbeat.status(),
          modelService.get(),
          sshService.list()
        ]);
        return runNexHubSelfCheck({
          homeDir,
          config,
          installedSkills,
          detectedTargets,
          heartbeat: hbStatus,
          modelService: model,
          sshState
        });
      },
      (report) => ({
        status: report.summary.error > 0 ? "partial" : "success",
        summary: `Self-check: ${report.summary.ok} ok, ${report.summary.warn} warn, ${report.summary.error} error`
      })
    ),
    history: (limit) => history.list(limit),
    localRecords: async () => {
      const [registeredProjects, driveMap, stored, scan] = await Promise.all([
        projectRegistry.list(),
        projectRegistry.getDriveMap(),
        configStore.get().catch(() => null),
        options.scanSessions()
      ]);
      return collectNexHubLocalRecords({
        state,
        registeredProjects,
        driveMap,
        sanitize: stored?.sanitizeSessions ?? true,
        sessions: scan.supported ? scan.sessions : [],
        readTranscript: scan.readTranscript
      });
    },
    registeredProjects: () => projectRegistry.list(),
    registerProject: (input) => tracked(
      "project.register",
      () => projectRegistry.register(input),
      (list) => ({
        status: "success",
        summary: `Registered project ${input.path} (${list.length} total)`
      })
    ),
    unregisterProject: (projectPath) => tracked(
      "project.unregister",
      () => projectRegistry.unregister(projectPath),
      (list) => ({
        status: "success",
        summary: `Unregistered project ${projectPath} (${list.length} remaining)`
      })
    ),
    modelGet: () => modelService.get(),
    modelSave: (input) => tracked(
      "model.save",
      () => modelService.save(input),
      (res) => ({
        status: "success",
        summary: `Saved model service ${res.model} (${res.protocol})`
      })
    ),
    modelClear: () => tracked(
      "model.clear",
      () => modelService.clear(),
      () => ({ status: "success", summary: "Cleared model service configuration" })
    ),
    modelTest: () => tracked(
      "model.test",
      () => modelService.testConnection(),
      (res) => ({
        status: res.connected ? "success" : "failed",
        summary: res.connected ? `Model test succeeded (${res.model} @ ${res.endpointHost}, ${res.durationMs}ms)` : `Model test failed (${res.model || "unconfigured"})`,
        ...res.error ? { error: res.error } : {}
      })
    ),
    sshList: () => sshService.list(),
    sshSave: (input) => tracked(
      "ssh.save",
      () => sshService.save(input),
      (res) => ({
        status: res.mcpSync.targets.some((item) => !item.ok) ? "partial" : "success",
        summary: `Saved SSH ${res.connection.name} (${res.connection.user}@${res.connection.host}:${res.connection.port}); ${res.mcpSync.profiles.length} ssh-mcp profile(s)`
      })
    ),
    sshDelete: (id) => tracked(
      "ssh.delete",
      () => sshService.remove(id),
      (res) => ({
        status: res.mcpSync.targets.some((item) => !item.ok) ? "partial" : "success",
        summary: `Deleted SSH ${res.deletedId}; ${res.mcpSync.profiles.length} ssh-mcp profile(s) remaining`
      })
    ),
    sshSetDefault: (id) => sshService.setDefault(id),
    sshTest: (id) => tracked(
      "ssh.test",
      () => sshService.testConnection(id),
      (res) => ({
        status: res.keyVerified ? res.errors.length > 0 ? "partial" : "success" : "failed",
        summary: `${res.message} (${res.durationMs}ms)`,
        ...res.errors.length > 0 ? { error: res.errors.join("; ") } : {}
      })
    ),
    sshSyncMcp: () => tracked(
      "ssh.syncMcp",
      () => sshService.syncMcpProfiles(),
      (res) => ({
        status: res.targets.some((item) => !item.ok) ? "partial" : "success",
        summary: `Synced ${res.profiles.length} ssh-mcp profile(s) to ${res.targets.filter((item) => item.ok).length}/${res.targets.length} client(s)`
      })
    ),
    migrationStatus: async () => {
      const [legacy, imported] = await Promise.all([
        readLegacyState(options.legacyDir ?? null),
        state.read(MIGRATION_KEY)
      ]);
      return migrationStatus(legacy, imported !== null);
    },
    runMigration: async (input) => {
      const legacy = await readLegacyState(options.legacyDir ?? null);
      if (!legacy) {
        throw new Error("No data from an earlier NexOrca release was found.");
      }
      return tracked(
        "migration.import",
        () => importLegacyState({
          legacy,
          state,
          vault: options.vault,
          confirmServerUrl: input.confirmServerUrl
        }),
        (res) => ({
          status: res.skipped.length > 0 ? "partial" : "success",
          summary: `Imported ${res.imported.join(", ") || "nothing"}${res.skipped.length > 0 ? `; skipped ${res.skipped.join("; ")}` : ""}`,
          ...res.secretsToReenter.length > 0 ? { error: `Enter again: ${res.secretsToReenter.join(", ")}` } : {}
        })
      );
    },
    start: async () => {
      await syncService.startIfEnabled();
      await heartbeat.reschedule();
    },
    dispose: () => {
      heartbeat.stop();
      syncService.dispose();
    }
  };
}

// src/worker/main.ts
var PLUGIN_VERSION = "1.0.0";
var STATUS_ITEM = "nexhub-status";
var STATE_CHANGING = /* @__PURE__ */ new Set([
  "nexhub.saveConfig",
  "nexhub.updateSettings",
  "nexhub.clearConfig",
  "nexhub.importLegacyConfig",
  "nexhub.installSkill",
  "nexhub.removeSkill",
  "nexhub.deployAssets",
  "nexhub.sync",
  "nexhub.autoSyncAction",
  "nexhub.sendHeartbeat",
  "nexhub.registerProject",
  "nexhub.unregisterProject",
  "nexhub.runMigration"
]);
var service = null;
function visibleError(error) {
  if (error instanceof Error && typeof error.code === "string") {
    return error;
  }
  return Object.assign(new Error(error instanceof Error ? error.message : String(error)), {
    code: "action_failed"
  });
}
async function refreshStatusBar(orca, current) {
  const summary = await current.summary().catch(() => null);
  if (!summary) {
    return;
  }
  const text = !summary.configured ? "NexHub \xB7 not configured" : ["NexHub", summary.serverHost, summary.autoSyncRunning ? "auto-sync" : null].filter(Boolean).join(" \xB7 ");
  await orca.host.call("statusBar.update", {
    id: STATUS_ITEM,
    text,
    tone: !summary.configured ? "neutral" : summary.heartbeatError ? "warning" : "success",
    tooltip: summary.heartbeatError ?? (summary.configured ? "NexHub is connected" : "Open the NexHub panel to connect a server")
  }).catch(() => void 0);
}
function workbenchHandlers(current) {
  return {
    status: () => current.status(),
    saveConfig: (input) => current.saveConfig(input),
    updateSettings: (input) => current.updateSettings(input),
    importLegacyConfig: () => current.importLegacyConfig(),
    clearConfig: () => current.clearConfig(),
    catalog: () => current.catalog(),
    installedSkills: () => current.installedSkills(),
    installSkill: (input) => current.installSkill(input),
    removeSkill: (input) => current.removeSkill(input),
    deployAssets: (input) => current.deployAssets(input),
    sync: (options) => current.sync(options),
    autoSyncStatus: () => current.autoSyncStatus(),
    autoSyncAction: (action) => current.autoSyncAction(action),
    autoSyncLog: (lines) => current.autoSyncLog(lines),
    sendHeartbeat: () => current.sendHeartbeat(),
    selfCheck: () => current.selfCheck(),
    history: (limit) => current.history(limit),
    localRecords: () => current.localRecords(),
    registeredProjects: () => current.registeredProjects(),
    registerProject: (input) => current.registerProject(input),
    unregisterProject: (projectPath) => current.unregisterProject(projectPath),
    modelGet: () => current.modelGet(),
    modelSave: (input) => current.modelSave(input),
    modelClear: () => current.modelClear(),
    modelTest: () => current.modelTest(),
    sshList: () => current.sshList(),
    sshSave: (input) => current.sshSave(input),
    sshDelete: (id) => current.sshDelete(id),
    sshSetDefault: (id) => current.sshSetDefault(id),
    sshTest: (id) => current.sshTest(id),
    sshSyncMcp: () => current.sshSyncMcp(),
    migrationStatus: () => current.migrationStatus(),
    runMigration: (input) => current.runMigration(input)
  };
}
async function activate(orca) {
  const host = orca.host;
  const current = await createNexHubService({
    state: new PluginStateStore(orca.storage),
    vault: new PluginSecretVault(orca.secrets),
    host,
    hostApiVersion: orca.api,
    appVersion: PLUGIN_VERSION,
    listProjects: () => listHostProjects(host),
    scanSessions: () => scanHostSessions(host),
    readMcpServers: createHostMcpReader(host),
    legacyDir: legacyStateDir(process.env.ORCA_USER_DATA_PATH)
  });
  service = current;
  const handle = orca.panels.handle.bind(orca.panels);
  const announce = async () => {
    await refreshStatusBar(orca, current);
    orca.panels.post("nexhub.statusChanged", { at: (/* @__PURE__ */ new Date()).toISOString() });
  };
  handle("nexhub.environment", () => current.environment());
  const handlers = workbenchHandlers(current);
  for (const name of NEXHUB_WORKBENCH_METHODS) {
    const request = `nexhub.${name}`;
    handle(request, async (input) => {
      try {
        const output = await handlers[name](input);
        if (STATE_CHANGING.has(request)) {
          await announce();
        }
        return output;
      } catch (error) {
        throw visibleError(error);
      }
    });
  }
  orca.commands.register("nexhub.syncNow", async () => {
    const result = await current.sync({ includeArtifacts: true });
    await announce();
    return `NexHub sync: ${result.sessions.uploaded} session(s) and ${result.artifacts.uploaded} artifact(s) uploaded, ${result.errors.length} error(s)`;
  });
  orca.commands.register("nexhub.sendHeartbeat", async () => {
    const result = await current.sendHeartbeat();
    await announce();
    return result.lastError ? `NexHub heartbeat failed: ${result.lastError}` : "NexHub heartbeat sent";
  });
  await current.start().catch((error) => {
    orca.log(`startup tasks not started: ${error instanceof Error ? error.message : String(error)}`);
  });
  await refreshStatusBar(orca, current);
}
async function deactivate() {
  service?.dispose();
  service = null;
}
export {
  deactivate,
  activate as default
};
