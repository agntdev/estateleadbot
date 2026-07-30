import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import { inlineButton, inlineKeyboard, registerMainMenuItem } from "../toolkit/index.js";
import { agentFrom, leadData, logActivity, now, rememberAgent, withLeadData, type Agent, type Lead, type LeadStatus } from "../leads-store.js";

registerMainMenuItem({ label: "Manage leads", data: "leads:show", order: 20 });

type ManagementSession = { managingLeadId?: string; managementInput?: "note" | `edit:${keyof Lead}`; managementExpiresAt?: number };
const composer = new Composer<Ctx>();
const statuses: LeadStatus[] = ["New", "Contacted", "Hot", "Cold"];
function session(ctx: Ctx): ManagementSession { return ctx.session as ManagementSession; }
function filters() { return inlineKeyboard([[inlineButton("All leads", "leads:filter:all"), inlineButton("Unassigned", "leads:filter:unassigned"), inlineButton("My leads", "leads:filter:mine")], [inlineButton("Back to menu", "menu:main")]]); }
function listText(leads: Lead[], label: string): string {
  if (leads.length === 0) return `No ${label.toLowerCase()} yet — new enquiries will appear here.`;
  return `${label}\n\n${leads.map((lead) => `${lead.name} · ${lead.propertyInterest}\n${lead.preferredLocation} · ${lead.status}`).join("\n\n")}`;
}
function listKeyboard(leads: Lead[], filter: string) { return inlineKeyboard([...leads.slice(0, 8).map((lead) => [inlineButton(`${lead.name} · ${lead.status}`, `lead:open:${lead.id}`)]), [inlineButton("All leads", "leads:filter:all"), inlineButton("Unassigned", "leads:filter:unassigned"), inlineButton("My leads", "leads:filter:mine")], [inlineButton("Back to menu", "menu:main")]]); }
function detail(lead: Lead): string {
  const owner = lead.assignedAgent?.displayName ?? "Unassigned";
  const notes = lead.internalNotes.length ? lead.internalNotes.map((note) => `• ${note}`).join("\n") : "No notes yet.";
  return `${lead.name}\n\nPhone: ${lead.phone}\nEmail: ${lead.email}\nInterest: ${lead.propertyInterest}\nLocation: ${lead.preferredLocation}\nBudget: ${lead.budget}\nStatus: ${lead.status}\nAssigned to: ${owner}\n\nNotes\n${notes}`;
}
function detailKeyboard(lead: Lead) { return inlineKeyboard([[inlineButton("Add note", `lead:note:${lead.id}`), inlineButton("Change status", `lead:status:${lead.id}`)], [inlineButton("Edit lead", `lead:edit:${lead.id}`), inlineButton("Assign to me", `lead:assign:${lead.id}`)], [inlineButton("Assign agent", `lead:assignto:${lead.id}`), inlineButton("View activity", `lead:activity:${lead.id}`)], [inlineButton("Back to leads", "leads:filter:all")]]); }
async function renderList(ctx: Ctx, filter: "all" | "unassigned" | "mine", edit: boolean): Promise<void> {
  const data = await leadData(ctx); const mine = ctx.from?.id;
  const leads = data.leads.filter((lead) => filter === "all" || (filter === "unassigned" ? !lead.assignedAgent : lead.assignedAgent?.telegramUserId === mine));
  const label = filter === "all" ? "Leads" : filter === "unassigned" ? "Unassigned leads" : "My leads";
  const payload = { reply_markup: listKeyboard(leads, filter) };
  if (edit) await ctx.editMessageText(listText(leads, label), payload); else await ctx.reply(listText(leads, label), payload);
}
async function renderLead(ctx: Ctx, id: string, edit: boolean): Promise<boolean> {
  const lead = (await leadData(ctx)).leads.find((item) => item.id === id);
  if (!lead) { const payload = { reply_markup: inlineKeyboard([[inlineButton("Back to leads", "leads:filter:all")]]) }; if (edit) await ctx.editMessageText("That lead is no longer available. Return to the lead list.", payload); else await ctx.reply("That lead is no longer available. Return to the lead list.", payload); return false; }
  const payload = { reply_markup: detailKeyboard(lead) }; if (edit) await ctx.editMessageText(detail(lead), payload); else await ctx.reply(detail(lead), payload); return true;
}
function ensureAgent(ctx: Ctx) { return agentFrom(ctx); }
async function registerAgent(ctx: Ctx): Promise<void> {
  const agent = ensureAgent(ctx); if (!agent) return;
  await withLeadData(ctx, (data) => rememberAgent(data, agent));
}

composer.command("leads", async (ctx) => { await registerAgent(ctx); await renderList(ctx, "all", false); });
composer.callbackQuery("leads:show", async (ctx) => { await ctx.answerCallbackQuery(); await registerAgent(ctx); await renderList(ctx, "all", true); });
composer.callbackQuery(/^leads:filter:(all|unassigned|mine)$/, async (ctx) => { await ctx.answerCallbackQuery(); await renderList(ctx, ctx.match[1] as "all" | "unassigned" | "mine", true); });
composer.callbackQuery(/^lead:open:(lead-\d+)$/, async (ctx) => { await ctx.answerCallbackQuery(); await renderLead(ctx, ctx.match[1], true); });

composer.callbackQuery(/^lead:status:(lead-\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery(); const id = ctx.match[1];
  const lead = (await leadData(ctx)).leads.find((item) => item.id === id);
  if (!lead) { await renderLead(ctx, id, true); return; }
  await ctx.editMessageText("Choose the current lead status.", { reply_markup: inlineKeyboard([statuses.slice(0, 2).map((status) => inlineButton(status, `lead:setstatus:${id}:${status}`)), statuses.slice(2).map((status) => inlineButton(status, `lead:setstatus:${id}:${status}`)), [inlineButton("Back to lead", `lead:open:${id}`)]] ) });
});
composer.callbackQuery(/^lead:setstatus:(lead-\d+):(New|Contacted|Hot|Cold)$/, async (ctx) => {
  await ctx.answerCallbackQuery(); const id = ctx.match[1]; const status = ctx.match[2] as LeadStatus; const agent = ensureAgent(ctx);
  if (!agent) { await ctx.reply("Open this from your Telegram account to update a lead."); return; }
  const changed = await withLeadData(ctx, (data) => { const lead = data.leads.find((item) => item.id === id); if (!lead) return false; rememberAgent(data, agent); lead.status = status; lead.lastUpdated = now().toISOString(); logActivity(data, id, agent, "status_changed", `Changed status to ${status}`); return true; });
  if (!changed) { await renderLead(ctx, id, true); return; } await renderLead(ctx, id, true);
});

composer.callbackQuery(/^lead:assign:(lead-\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery(); const id = ctx.match[1]; const agent = ensureAgent(ctx);
  if (!agent) { await ctx.reply("Open this from your Telegram account to assign a lead."); return; }
  const changed = await withLeadData(ctx, (data) => { const lead = data.leads.find((item) => item.id === id); if (!lead) return false; rememberAgent(data, agent); lead.assignedAgent = agent; lead.lastUpdated = now().toISOString(); logActivity(data, id, agent, "assigned", `Assigned to ${agent.displayName}`); return true; });
  if (!changed) { await renderLead(ctx, id, true); return; } await renderLead(ctx, id, true);
});

composer.callbackQuery(/^lead:assignto:(lead-\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery(); const id = ctx.match[1]; const agents = (await leadData(ctx)).agents;
  if (agents.length === 0) { await ctx.editMessageText("No agents are available yet. An agent can open Manage leads to join the assignment list.", { reply_markup: inlineKeyboard([[inlineButton("Back to lead", `lead:open:${id}`)]]) }); return; }
  await ctx.editMessageText("Choose an agent for this lead.", { reply_markup: inlineKeyboard([...agents.slice(0, 8).map((agent) => [inlineButton(agent.displayName, `lead:setagent:${id}:${agent.telegramUserId}`)]), [inlineButton("Back to lead", `lead:open:${id}`)]]) });
});
composer.callbackQuery(/^lead:setagent:(lead-\d+):(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery(); const id = ctx.match[1]; const targetId = Number(ctx.match[2]); const actor = ensureAgent(ctx);
  if (!actor) { await ctx.reply("Open this from your Telegram account to assign a lead."); return; }
  const changed = await withLeadData(ctx, (data) => { const lead = data.leads.find((item) => item.id === id); const target = data.agents.find((item) => item.telegramUserId === targetId); if (!lead || !target) return false; rememberAgent(data, actor); lead.assignedAgent = target; lead.lastUpdated = now().toISOString(); logActivity(data, id, actor, "assigned", `Assigned to ${target.displayName}`); return true; });
  if (!changed) { await renderLead(ctx, id, true); return; } await renderLead(ctx, id, true);
});

composer.callbackQuery(/^lead:activity:(lead-\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery(); const id = ctx.match[1]; const data = await leadData(ctx); const lead = data.leads.find((item) => item.id === id);
  if (!lead) { await renderLead(ctx, id, true); return; }
  const activities = data.activities.filter((item) => item.leadId === id);
  const text = activities.length ? `Activity\n\n${activities.slice(-10).map((item) => `${data.agents.find((agent: Agent) => agent.telegramUserId === item.agentId)?.displayName ?? "Agent"}: ${item.details}`).join("\n")}` : "No activity has been recorded for this lead yet.";
  await ctx.editMessageText(text, { reply_markup: inlineKeyboard([[inlineButton("Back to lead", `lead:open:${id}`)]]) });
});

composer.callbackQuery(/^lead:note:(lead-\d+)$/, async (ctx) => { await ctx.answerCallbackQuery(); session(ctx).managingLeadId = ctx.match[1]; session(ctx).managementInput = "note"; session(ctx).managementExpiresAt = now().getTime() + 15 * 60_000; await ctx.reply("Add an internal note for this lead.", { reply_markup: { force_reply: true, input_field_placeholder: "Write a concise note" } }); });
composer.callbackQuery(/^lead:edit:(lead-\d+)$/, async (ctx) => { await ctx.answerCallbackQuery(); const id = ctx.match[1]; if (!(await renderLead(ctx, id, false))) return; await ctx.reply("Choose what to update.", { reply_markup: inlineKeyboard([[inlineButton("Name", `lead:field:${id}:name`), inlineButton("Phone", `lead:field:${id}:phone`)], [inlineButton("Email", `lead:field:${id}:email`), inlineButton("Interest", `lead:field:${id}:propertyInterest`)], [inlineButton("Location", `lead:field:${id}:preferredLocation`), inlineButton("Budget", `lead:field:${id}:budget`)]] ) }); });
composer.callbackQuery(/^lead:field:(lead-\d+):(name|phone|email|propertyInterest|preferredLocation|budget)$/, async (ctx) => { await ctx.answerCallbackQuery(); session(ctx).managingLeadId = ctx.match[1]; session(ctx).managementInput = `edit:${ctx.match[2]}` as ManagementSession["managementInput"]; session(ctx).managementExpiresAt = now().getTime() + 15 * 60_000; await ctx.reply(`Send the new ${ctx.match[2] === "preferredLocation" ? "location" : ctx.match[2]}.`, { reply_markup: { force_reply: true, input_field_placeholder: "Type the updated detail" } }); });

composer.on("message:text", async (ctx, next) => {
  const state = session(ctx); if (!state.managementInput || !state.managingLeadId) return next();
  if (state.managementExpiresAt && now().getTime() > state.managementExpiresAt) { delete state.managementInput; delete state.managingLeadId; await ctx.reply("That edit expired. Open the lead again to continue."); return; }
  const text = ctx.message.text.trim(); if (text.length < 2 || text.length > 500) { await ctx.reply("Add a short, clear detail and try again."); return; }
  const id = state.managingLeadId; const input = state.managementInput; const agent = ensureAgent(ctx);
  if (!agent) { await ctx.reply("Open this from your Telegram account to update a lead."); return; }
  const changed = await withLeadData(ctx, (data) => { const lead = data.leads.find((item) => item.id === id); if (!lead) return false; rememberAgent(data, agent); if (input === "note") { lead.internalNotes.push(text); logActivity(data, id, agent, "note_added", "Added an internal note"); } else { const field = input.slice(5) as "name" | "phone" | "email" | "propertyInterest" | "preferredLocation" | "budget"; lead[field] = text; logActivity(data, id, agent, "lead_edited", `Updated ${field}`); } lead.lastUpdated = now().toISOString(); return true; });
  delete state.managementInput; delete state.managingLeadId; delete state.managementExpiresAt;
  if (!changed) { await ctx.reply("That lead is no longer available. Return to the lead list."); return; } await renderLead(ctx, id, false);
});

export default composer;
