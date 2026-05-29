import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectCreateRequest, type SubjectListParams, type SubjectPatch, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-asana";
const VERSION = "0.1.0";
const SUBJECT_KIND = "asana.task";
const TASK_FIELDS = [
  "gid",
  "name",
  "notes",
  "completed",
  "created_at",
  "modified_at",
  "assignee.gid",
  "assignee.name",
  "assignee.email",
  "permalink_url",
  "tags.gid",
  "tags.name",
  "memberships.project.gid",
  "memberships.project.name",
  "memberships.section.gid",
  "memberships.section.name",
  "due_on",
  "due_at",
].join(",");

interface Config {
  baseUrl: string;
  token: string;
  projectGid: string;
  workspaceGid?: string;
  defaultTags: string[];
}

interface AsanaUser {
  gid?: string;
  name?: string;
  email?: string;
}

interface AsanaTag {
  gid?: string;
  name?: string;
}

interface AsanaTask {
  gid: string;
  name?: string;
  notes?: string;
  completed?: boolean;
  created_at?: string;
  modified_at?: string;
  assignee?: AsanaUser | null;
  permalink_url?: string;
  tags?: AsanaTag[];
  memberships?: Array<{
    project?: { gid?: string; name?: string };
    section?: { gid?: string; name?: string };
  }>;
  due_on?: string | null;
  due_at?: string | null;
}

interface AsanaPage<T> {
  data?: T[];
  next_page?: {
    offset?: string | null;
  } | null;
}

interface AsanaEnvelope<T> {
  data: T;
}

function readConfig(): Config {
  const token = process.env.ASANA_ACCESS_TOKEN;
  const projectGid = process.env.ASANA_PROJECT_GID;
  if (!token) throw new Error("ASANA_ACCESS_TOKEN is required");
  if (!projectGid) throw new Error("ASANA_PROJECT_GID is required");
  return {
    baseUrl: (process.env.ASANA_BASE_URL ?? "https://app.asana.com/api/1.0").replace(/\/+$/, ""),
    token,
    projectGid,
    workspaceGid: process.env.ASANA_WORKSPACE_GID,
    defaultTags: splitCsv(process.env.ASANA_DEFAULT_TAGS),
  };
}

function splitCsv(raw: string | undefined): string[] {
  return raw?.split(",").map((item) => item.trim()).filter(Boolean) ?? [];
}

function taskId(gid: string): string {
  return `${SUBJECT_KIND}:${gid}`;
}

function parseTaskId(id: string): string {
  if (id.startsWith(`${SUBJECT_KIND}:`)) return id.slice(`${SUBJECT_KIND}:`.length);
  if (/^\d+$/.test(id)) return id;
  throw new Error(`expected id '${SUBJECT_KIND}:<task-gid>', got '${id}'`);
}

function statusFromTask(task: AsanaTask): SubjectStatus {
  return task.completed ? "done" : "ready";
}

function nativeStatus(task: AsanaTask): string {
  return task.completed ? "completed" : "incomplete";
}

function tagLabels(task: AsanaTask): string[] {
  return (task.tags ?? []).map((tag) => tag.name ?? tag.gid).filter((tag): tag is string => Boolean(tag));
}

function tagKeys(task: AsanaTask): Set<string> {
  const keys = new Set<string>();
  for (const tag of task.tags ?? []) {
    if (tag.name) keys.add(tag.name);
    if (tag.gid) keys.add(tag.gid);
  }
  return keys;
}

function subjectFromTask(task: AsanaTask): Subject {
  return {
    id: taskId(task.gid),
    kind: SUBJECT_KIND,
    title: task.name ?? task.gid,
    description: task.notes || undefined,
    status: statusFromTask(task),
    created_at: task.created_at ?? task.modified_at ?? new Date().toISOString(),
    updated_at: task.modified_at ?? task.created_at ?? new Date().toISOString(),
    labels: tagLabels(task),
    assignee: task.assignee?.name,
    url: task.permalink_url,
    native_status: nativeStatus(task),
    custom: {
      asana_gid: task.gid,
      assignee_gid: task.assignee?.gid,
      assignee_email: task.assignee?.email,
      tags: task.tags,
      memberships: task.memberships,
      due_on: task.due_on,
      due_at: task.due_at,
    },
  };
}

function matchesFilters(task: AsanaTask, params: SubjectListParams): boolean {
  if (params.status && params.status.length > 0 && !params.status.includes(statusFromTask(task))) return false;
  if (params.assignee && params.assignee.length > 0) {
    const assignee = task.assignee;
    if (!assignee) return false;
    const values = new Set([assignee.gid, assignee.name, assignee.email].filter((value): value is string => Boolean(value)));
    if (!params.assignee.some((needle) => values.has(needle))) return false;
  }
  const tags = tagKeys(task);
  if (params.labels_all && !params.labels_all.every((label) => tags.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => tags.has(label))) return false;
  if (params.updated_since && task.modified_at && new Date(task.modified_at) < new Date(params.updated_since)) return false;
  return true;
}

function createPayload(config: Config, params: SubjectCreateRequest): Record<string, unknown> {
  const data: Record<string, unknown> = {
    name: params.title,
    notes: params.description,
    projects: [config.projectGid],
  };
  if (params.status === "done" || params.status === "cancelled") data.completed = true;
  if (params.assignee) data.assignee = params.assignee;
  const tags = [...new Set([...config.defaultTags, ...(params.labels ?? [])])];
  if (tags.length > 0) data.tags = tags;
  if (params.custom && typeof params.custom.due_on === "string") data.due_on = params.custom.due_on;
  if (params.custom && typeof params.custom.due_at === "string") data.due_at = params.custom.due_at;
  if (params.custom && typeof params.custom.parent === "string") data.parent = params.custom.parent;
  return { data };
}

function updatePayload(patch: SubjectPatch): Record<string, unknown> | null {
  const data: Record<string, unknown> = {};
  if (patch.status) data.completed = patch.status === "done" || patch.status === "cancelled";
  if (patch.assignee !== undefined) data.assignee = patch.assignee;
  if (patch.custom && typeof patch.custom.name === "string") data.name = patch.custom.name;
  if (patch.custom && typeof patch.custom.description === "string") data.notes = patch.custom.description;
  if (patch.custom && typeof patch.custom.due_on === "string") data.due_on = patch.custom.due_on;
  if (patch.custom && typeof patch.custom.due_at === "string") data.due_at = patch.custom.due_at;
  return Object.keys(data).length > 0 ? { data } : null;
}

class AsanaClient {
  constructor(private readonly config: Config) {}

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.config.token}`);
    headers.set("Accept", "application/json");
    if (init.body !== undefined && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    const response = await fetch(`${this.config.baseUrl}${path}`, { ...init, headers });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`Asana API ${response.status} ${response.statusText}: ${body.slice(0, 500)}`);
    }
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  async list(params: SubjectListParams): Promise<AsanaPage<AsanaTask>> {
    const query = new URLSearchParams();
    query.set("project", this.config.projectGid);
    query.set("limit", String(Math.max(1, Math.min(params.limit ?? 50, 100))));
    query.set("opt_fields", TASK_FIELDS);
    if (params.cursor) query.set("offset", params.cursor);
    return this.request<AsanaPage<AsanaTask>>(`/tasks?${query}`);
  }

  async get(gid: string): Promise<AsanaTask> {
    const query = new URLSearchParams({ opt_fields: TASK_FIELDS });
    const response = await this.request<AsanaEnvelope<AsanaTask>>(`/tasks/${encodeURIComponent(gid)}?${query}`);
    return response.data;
  }

  async create(params: SubjectCreateRequest): Promise<AsanaTask> {
    const created = await this.request<AsanaEnvelope<AsanaTask>>("/tasks", {
      method: "POST",
      body: JSON.stringify(createPayload(this.config, params)),
    });
    return this.get(created.data.gid);
  }

  async addTag(gid: string, tag: string): Promise<void> {
    await this.request(`/tasks/${encodeURIComponent(gid)}/addTag`, {
      method: "POST",
      body: JSON.stringify({ data: { tag } }),
    });
  }

  async removeTag(gid: string, tag: string): Promise<void> {
    await this.request(`/tasks/${encodeURIComponent(gid)}/removeTag`, {
      method: "POST",
      body: JSON.stringify({ data: { tag } }),
    });
  }

  async addComment(gid: string, comment: string): Promise<void> {
    await this.request(`/tasks/${encodeURIComponent(gid)}/stories`, {
      method: "POST",
      body: JSON.stringify({ data: { text: comment } }),
    });
  }

  async update(gid: string, patch: SubjectPatch): Promise<AsanaTask> {
    const payload = updatePayload(patch);
    if (payload) {
      await this.request(`/tasks/${encodeURIComponent(gid)}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
    }
    for (const tag of patch.labels_add ?? []) await this.addTag(gid, tag);
    for (const tag of patch.labels_remove ?? []) await this.removeTag(gid, tag);
    if (patch.comment) await this.addComment(gid, patch.comment);
    return this.get(gid);
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: AsanaClient } | null = null;
  const runtime = (): { client: AsanaClient } => {
    cached ??= { client: new AsanaClient(readConfig()) };
    return cached;
  };
  return {
    async list(params) {
      const { client } = runtime();
      const result = await client.list(params);
      return {
        subjects: (result.data ?? []).filter((task) => matchesFilters(task, params)).map(subjectFromTask),
        next_cursor: result.next_page?.offset ?? null,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client } = runtime();
      return subjectFromTask(await client.get(parseTaskId(params.id)));
    },
    async create(params) {
      const { client } = runtime();
      return subjectFromTask(await client.create(params));
    },
    async update(params) {
      const { client } = runtime();
      return subjectFromTask(await client.update(parseTaskId(params.id), params.patch));
    },
    async status(params) {
      const { client } = runtime();
      return subjectFromTask(await client.update(parseTaskId(params.id), { status: params.status }));
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: true,
        supports_pagination: true,
        native_status_values: ["incomplete", "completed"],
        status_dispatch_hints: [
          { native_status: "incomplete", status: "ready" },
          { native_status: "completed", status: "done" },
        ],
        custom_fields: ["asana_gid", "assignee_gid", "assignee_email", "tags", "memberships", "due_on", "due_at"],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.request("/users/me");
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export { AsanaClient, matchesFilters, parseTaskId, statusFromTask, subjectFromTask, tagLabels, updatePayload };

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "Asana tasks subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "ASANA_ACCESS_TOKEN", description: "Asana personal access token or OAuth token.", required: true, sensitive: true },
    { name: "ASANA_PROJECT_GID", description: "Default Asana project gid.", required: true },
    { name: "ASANA_BASE_URL", description: "Asana API base URL. Defaults to https://app.asana.com/api/1.0.", required: false },
    { name: "ASANA_WORKSPACE_GID", description: "Optional Asana workspace gid.", required: false },
    { name: "ASANA_DEFAULT_TAGS", description: "Comma-separated tag gids added to created tasks.", required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
