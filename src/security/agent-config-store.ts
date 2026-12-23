import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  AgentConfig,
  type AgentConfigValue,
  type AgentConnection,
  type ModelProfile,
} from "../contracts/agent-config.js";
import {
  SecretStore,
  defaultSecretRef,
  secretRefForConnection,
  writePrivateJson,
} from "./secret-store.js";

export class AgentConfigError extends Error {
  readonly code: "invalid_config" | "unreadable_config";
  constructor(code: "invalid_config" | "unreadable_config", message: string) {
    super(message);
    this.name = "AgentConfigError";
    this.code = code;
  }
}

export interface EffectiveAgentConfig extends AgentConfigValue {
  /** Resolved connection/profile id, when a reusable profile was applied. */
  resolvedProfileId?: string;
  resolvedConnectionId?: string;
}

function normalizeBase(value: string): string {
  return value.replace(/\/+$/, "");
}

function stripSecrets(config: AgentConfigValue): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...config };
  delete copy["apiKey"];
  if (Array.isArray(config.connections)) {
    copy["connections"] = config.connections.map((conn) => {
      const clean: Record<string, unknown> = { ...conn };
      delete clean["apiKey"];
      return clean;
    });
  }
  return copy;
}

function hydrateSecrets(config: AgentConfigValue, secrets: SecretStore): AgentConfigValue {
  const key = secrets.get(config.secretRef) ?? "";
  return {
    ...config,
    apiKey: key,
    connections: config.connections?.map((conn) => ({
      ...conn,
      apiKey: secrets.get(conn.secretRef ?? secretRefForConnection(conn.id)) ?? "",
    })),
  };
}

/**
 * Read agent-config.json, hydrating secrets from secrets.json. Legacy
 * plaintext apiKey values are migrated into the secret store automatically.
 */
export function loadAgentConfig(file: string, dataDir = path.dirname(file)): AgentConfigValue {
  const secrets = new SecretStore(dataDir);
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return hydrateSecrets(AgentConfig.parse({}), secrets);
    }
    if (err instanceof SyntaxError) {
      throw new AgentConfigError("invalid_config", "Invalid agent-config.json. Check provider, base URL, model and language.");
    }
    throw new AgentConfigError("unreadable_config", "Cannot read agent-config.json. Check the file and permissions.");
  }
  let parsed: AgentConfigValue;
  try {
    parsed = AgentConfig.parse(raw);
  } catch (err) {
    if (err instanceof z.ZodError) {
      throw new AgentConfigError("invalid_config", "Invalid agent-config.json. Check provider, base URL, model and language.");
    }
    throw err;
  }
  let changed = false;
  if (parsed.apiKey) {
    const ref = parsed.secretRef ?? defaultSecretRef();
    secrets.set(ref, parsed.apiKey);
    parsed = { ...parsed, apiKey: "", secretRef: ref };
    changed = true;
  }
  if (parsed.connections?.some((conn) => conn.apiKey)) {
    parsed = {
      ...parsed,
      connections: parsed.connections.map((conn) => {
        if (!conn.apiKey) return conn;
        const ref = conn.secretRef ?? secretRefForConnection(conn.id);
        secrets.set(ref, conn.apiKey);
        changed = true;
        return { ...conn, apiKey: undefined, secretRef: ref };
      }),
    };
  }
  if (changed) writePrivateJson(file, stripSecrets(parsed));
  return hydrateSecrets(parsed, secrets);
}

function mergeConnectionSecrets(
  incoming: AgentConnection[] | undefined,
  previous: AgentConnection[] | undefined,
  secrets: SecretStore,
): AgentConnection[] | undefined {
  if (!incoming) return previous;
  const prevById = new Map((previous ?? []).map((c) => [c.id, c]));
  return incoming.map((conn) => {
    const prev = prevById.get(conn.id);
    const ref = conn.secretRef ?? prev?.secretRef ?? secretRefForConnection(conn.id);
    const key = conn.apiKey ?? "";
    if (key) secrets.set(ref, key);
    else if (prev && normalizeBase(prev.baseUrl) !== normalizeBase(conn.baseUrl)) {
      // Do not forward a saved key to a different endpoint.
      if (!conn.secretRef) secrets.delete(ref);
    }
    const clean: AgentConnection = { ...conn, secretRef: ref };
    delete (clean as { apiKey?: string }).apiKey;
    return clean;
  });
}

function applyProfileToTopLevel(
  config: AgentConfigValue,
  profile: ModelProfile,
  connection: AgentConnection | undefined,
  secrets: SecretStore,
): AgentConfigValue {
  const secretRef = connection?.secretRef ?? config.secretRef;
  const key = secrets.get(secretRef) ?? "";
  return {
    ...config,
    provider: profile.provider,
    baseUrl: connection?.baseUrl ?? config.baseUrl,
    model: profile.model || config.model,
    allowExternalModel: connection?.allowExternalModel ?? profile.allowExternalModel ?? config.allowExternalModel,
    secretRef,
    apiKey: key,
    contextSize: profile.contextSize ?? null,
    inputPrice: profile.inputPrice ?? null,
    outputPrice: profile.outputPrice ?? null,
    cacheReadPrice: profile.cacheReadPrice ?? null,
    analysisEngine: profile.analysisEngine,
    language: profile.language ?? config.language,
    timeoutMs: profile.timeoutMs ?? config.timeoutMs,
    maxRetries: profile.maxRetries ?? config.maxRetries,
    activeProfileId: profile.id,
    activeConnectionId: connection?.id ?? config.activeConnectionId,
  };
}

const LanguageOnly = z.object({ language: z.enum(["tr", "en"]) }).strict();

/**
 * Persist an agent configuration update. Secrets are written to secrets.json;
 * agent-config.json never contains plaintext keys. Backward-compatible with
 * single-connection payloads and language-only updates.
 */
export function saveAgentConfig(file: string, dataDir: string, body: unknown): AgentConfigValue {
  const secrets = new SecretStore(dataDir);
  const previous = loadAgentConfig(file, dataDir);
  const languageOnly = LanguageOnly.safeParse(body);
  const input = languageOnly.success ? { ...previous, ...languageOnly.data } : body;
  let config = AgentConfig.parse(input);

  // Connections: store each provided key under its own secretRef.
  const connections = mergeConnectionSecrets(config.connections, previous.connections, secrets);
  config = {
    ...config,
    connections,
    modelProfiles: config.modelProfiles ?? previous.modelProfiles,
  };

  // Top-level key: keep the previous key only when the endpoint is unchanged.
  // Connection refs (conn:*) belong to their connections and are never deleted here.
  const prevTopRef = previous.secretRef && !previous.secretRef.startsWith("conn:")
    ? previous.secretRef
    : defaultSecretRef();
  let topRef = config.secretRef ?? prevTopRef;
  const incomingKey = config.apiKey;
  const baseChanged = normalizeBase(config.baseUrl) !== normalizeBase(previous.baseUrl);
  const matchingConnection = connections?.find((c) =>
    c.baseUrl && normalizeBase(c.baseUrl) === normalizeBase(config.baseUrl));
  if (incomingKey) {
    secrets.set(topRef, incomingKey);
  } else if (matchingConnection) {
    topRef = matchingConnection.secretRef ?? secretRefForConnection(matchingConnection.id);
  } else if (!baseChanged) {
    const previousTopKey = secrets.get(prevTopRef);
    if (previousTopKey) secrets.set(topRef, previousTopKey);
  } else if (!languageOnly.success && secrets.get(topRef) !== undefined) {
    // Endpoint changed with no key: do not forward the old key.
    secrets.delete(topRef);
  }
  config = { ...config, secretRef: topRef, apiKey: "" };

  // Reusable model profiles + active profile sync.
  if (config.modelProfiles) {
    const prevProfiles = new Map((previous.modelProfiles ?? []).map((p) => [p.id, p]));
    config = {
      ...config,
      modelProfiles: config.modelProfiles.map((profile) => {
        const prev = prevProfiles.get(profile.id);
        return prev && profile.connectionId === undefined ? { ...profile, connectionId: prev.connectionId } : profile;
      }),
    };
  }
  const activeProfile = config.activeProfileId
    ? config.modelProfiles?.find((p) => p.id === config.activeProfileId)
    : undefined;
  if (activeProfile) {
    const connection = activeProfile.connectionId
      ? config.connections?.find((c) => c.id === activeProfile.connectionId)
      : config.connections?.find((c) => c.id === config.activeConnectionId);
    config = applyProfileToTopLevel(config, activeProfile, connection, secrets);
  } else if (config.activeConnectionId) {
    const connection = config.connections?.find((c) => c.id === config.activeConnectionId);
    if (connection) {
      const ref = connection.secretRef ?? secretRefForConnection(connection.id);
      config = {
        ...config,
        baseUrl: connection.baseUrl || config.baseUrl,
        allowExternalModel: connection.allowExternalModel,
        secretRef: ref,
        apiKey: "",
      };
    }
  }

  const clean = { ...config, apiKey: "" };
  writePrivateJson(file, stripSecrets(clean));
  return hydrateSecrets(clean, secrets);
}

/** Resolve the active reusable profile + connection into a flat config. */
export function resolveEffectiveAgentConfig(
  config: AgentConfigValue,
  profileId?: string | null,
  dataDir?: string,
): EffectiveAgentConfig {
  const secrets = dataDir ? new SecretStore(dataDir) : undefined;
  const id = profileId ?? config.activeProfileId;
  if (!id) {
    const conn = config.connections?.find((c) => c.id === config.activeConnectionId);
    if (conn) {
      const ref = conn.secretRef ?? secretRefForConnection(conn.id);
      return {
        ...config,
        baseUrl: conn.baseUrl || config.baseUrl,
        allowExternalModel: conn.allowExternalModel,
        secretRef: ref,
        apiKey: secrets?.get(ref) ?? config.apiKey,
        resolvedConnectionId: conn.id,
      };
    }
    return config;
  }
  const profile = config.modelProfiles?.find((p) => p.id === id);
  if (!profile) return config;
  const connection = profile.connectionId
    ? config.connections?.find((c) => c.id === profile.connectionId)
    : config.connections?.find((c) => c.id === config.activeConnectionId);
  const secretRef = connection?.secretRef ?? config.secretRef;
  const key = secrets?.get(secretRef) ?? config.apiKey;
  return {
    ...config,
    provider: profile.provider,
    baseUrl: connection?.baseUrl ?? config.baseUrl,
    model: profile.model || config.model,
    allowExternalModel: connection?.allowExternalModel ?? profile.allowExternalModel ?? config.allowExternalModel,
    secretRef,
    apiKey: key,
    contextSize: profile.contextSize ?? config.contextSize,
    inputPrice: profile.inputPrice ?? config.inputPrice,
    outputPrice: profile.outputPrice ?? config.outputPrice,
    cacheReadPrice: profile.cacheReadPrice ?? config.cacheReadPrice,
    analysisEngine: profile.analysisEngine ?? config.analysisEngine,
    language: profile.language ?? config.language,
    timeoutMs: profile.timeoutMs ?? config.timeoutMs,
    maxRetries: profile.maxRetries ?? config.maxRetries,
    resolvedProfileId: profile.id,
    resolvedConnectionId: connection?.id,
  };
}

/** Public representation safe to return over HTTP (no secret values or refs). */
export function publicAgentConfig(config: AgentConfigValue): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...config };
  delete copy["apiKey"];
  delete copy["secretRef"];
  if (Array.isArray(config.connections)) {
    copy["connections"] = config.connections.map((conn) => {
      const clean: Record<string, unknown> = { ...conn };
      delete clean["apiKey"];
      delete clean["secretRef"];
      return clean;
    });
  }
  return copy;
}
