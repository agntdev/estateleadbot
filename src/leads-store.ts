import type { Ctx } from "./bot.js";
import { defaultRedisStorage } from "./toolkit/index.js";
import type { StorageAdapter } from "grammy";

export type LeadStatus = "New" | "Contacted" | "Hot" | "Cold";

export interface Lead {
  id: string;
  name: string;
  phone: string;
  email: string;
  propertyInterest: string;
  preferredLocation: string;
  budget: string;
  creationTimestamp: string;
  assignedAgent?: Agent;
  status: LeadStatus;
  internalNotes: string[];
  lastUpdated: string;
}

export interface Agent {
  telegramUserId: number;
  displayName: string;
  role: "agent";
}

export interface Activity {
  actionType: string;
  leadId: string;
  agentId: number;
  timestamp: string;
  details: string;
}

export interface LeadData {
  nextLeadNumber: number;
  leads: Lead[];
  agents: Agent[];
  activities: Activity[];
}

const emptyData = (): LeadData => ({ nextLeadNumber: 1, leads: [], agents: [], activities: [] });
const KEY = "real-estate-leads:v1";

/** One clock seam for every timestamp in the feature. Tests may replace it. */
let clock = () => new Date();
export function now(): Date {
  return clock();
}
export function setClockForTests(next: (() => Date) | undefined): void {
  clock = next ?? (() => new Date());
}

type WorkerBindings = {
  CHAT_DO?: { idFromName(name: string): unknown; get(id: unknown): { fetch(url: string, init?: RequestInit): Promise<Response> } };
};
type HarnessSession = { __leadManagerData?: LeadData };

function workerBindings(ctx: Ctx): WorkerBindings | undefined {
  return (ctx as unknown as { env?: WorkerBindings }).env;
}

function nodeStore(): StorageAdapter<LeadData> | undefined {
  if (typeof process === "undefined" || !process.env.REDIS_URL) return undefined;
  return defaultRedisStorage<LeadData>(process.env.REDIS_URL);
}

async function read(ctx: Ctx): Promise<LeadData> {
  const bindings = workerBindings(ctx);
  if (bindings?.CHAT_DO) {
    const stub = bindings.CHAT_DO.get(bindings.CHAT_DO.idFromName("lead-manager:global"));
    const response = await stub.fetch("https://do/leads", { method: "GET" });
    return response.status === 204 ? emptyData() : (await response.json()) as LeadData;
  }
  const store = nodeStore();
  if (store) return (await store.read(KEY)) ?? emptyData();
  // The tokenless harness has no deployment store. Its toolkit session is fresh
  // per replay, keeping test data isolated; deployed runtimes use Redis or a DO.
  return (ctx.session as HarnessSession).__leadManagerData ?? emptyData();
}

async function write(ctx: Ctx, data: LeadData): Promise<void> {
  const bindings = workerBindings(ctx);
  if (bindings?.CHAT_DO) {
    const stub = bindings.CHAT_DO.get(bindings.CHAT_DO.idFromName("lead-manager:global"));
    await stub.fetch("https://do/leads", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    });
    return;
  }
  const store = nodeStore();
  if (store) {
    await store.write(KEY, data);
    return;
  }
  (ctx.session as HarnessSession).__leadManagerData = data;
}

export async function withLeadData<T>(ctx: Ctx, change: (data: LeadData) => T): Promise<T> {
  const data = await read(ctx);
  const result = change(data);
  await write(ctx, data);
  return result;
}

export async function leadData(ctx: Ctx): Promise<LeadData> {
  return read(ctx);
}

export function agentFrom(ctx: Ctx): Agent | undefined {
  if (!ctx.from) return undefined;
  return {
    telegramUserId: ctx.from.id,
    displayName: [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(" ") || "Agent",
    role: "agent",
  };
}

export function rememberAgent(data: LeadData, agent: Agent): void {
  const at = data.agents.findIndex((item) => item.telegramUserId === agent.telegramUserId);
  if (at >= 0) data.agents[at] = agent;
  else data.agents.push(agent);
}

export function logActivity(data: LeadData, leadId: string, agent: Agent, actionType: string, details: string): void {
  data.activities.push({ actionType, leadId, agentId: agent.telegramUserId, timestamp: now().toISOString(), details });
}
