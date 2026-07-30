import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import { inlineButton, inlineKeyboard, registerMainMenuItem } from "../toolkit/index.js";
import { now, withLeadData, type Lead } from "../leads-store.js";

registerMainMenuItem({ label: "Submit lead", data: "lead:submit", order: 10 });

type Field = "name" | "phone" | "email" | "propertyInterest" | "preferredLocation" | "budget";
type Draft = Partial<Pick<Lead, Field>>;
type FlowSession = { leadStep?: Field | "interest" | "confirming"; leadDraft?: Draft; leadEditing?: Field; leadExpiresAt?: number };
const composer = new Composer<Ctx>();

const forceReply = (placeholder: string) => ({ reply_markup: { force_reply: true as const, input_field_placeholder: placeholder } });
const interestKeyboard = inlineKeyboard([
  [inlineButton("Buy a property", "lead:interest:Buy"), inlineButton("Rent a property", "lead:interest:Rent")],
  [inlineButton("Sell a property", "lead:interest:Sell")],
]);
const fieldLabels: Record<Field, string> = {
  name: "Name", phone: "Phone", email: "Email", propertyInterest: "Interest", preferredLocation: "Location", budget: "Budget",
};

function session(ctx: Ctx): FlowSession { return ctx.session as FlowSession; }
function setStep(ctx: Ctx, step: FlowSession["leadStep"]): void {
  const state = session(ctx); state.leadStep = step; state.leadExpiresAt = now().getTime() + 15 * 60_000;
}
function clear(ctx: Ctx): void {
  const state = session(ctx); delete state.leadStep; delete state.leadDraft; delete state.leadEditing; delete state.leadExpiresAt;
}
function draft(ctx: Ctx): Draft { return (session(ctx).leadDraft ??= {}); }
function promptFor(field: Field): { text: string; placeholder: string } {
  const prompts: Record<Exclude<Field, "propertyInterest">, { text: string; placeholder: string }> = {
    name: { text: "What’s your name?", placeholder: "Your full name" },
    phone: { text: "What’s the best phone number to reach you?", placeholder: "Phone number" },
    email: { text: "What’s your email address?", placeholder: "you@example.com" },
    preferredLocation: { text: "Which location do you prefer?", placeholder: "City or neighbourhood" },
    budget: { text: "What budget are you working with?", placeholder: "For example, 500,000" },
  };
  return prompts[field as Exclude<Field, "propertyInterest">];
}
function summary(value: Draft): string {
  return `Please review your lead details:\n\nName: ${value.name}\nPhone: ${value.phone}\nEmail: ${value.email}\nInterest: ${value.propertyInterest}\nLocation: ${value.preferredLocation}\nBudget: ${value.budget}`;
}
function summaryKeyboard() {
  return inlineKeyboard([
    [inlineButton("Edit name", "lead:edit:name"), inlineButton("Edit phone", "lead:edit:phone")],
    [inlineButton("Edit email", "lead:edit:email"), inlineButton("Edit interest", "lead:edit:propertyInterest")],
    [inlineButton("Edit location", "lead:edit:preferredLocation"), inlineButton("Edit budget", "lead:edit:budget")],
    [inlineButton("Save lead", "lead:confirm"), inlineButton("Start over", "lead:restart")],
  ]);
}
function valid(field: Field, value: string): string | undefined {
  if (value.length > 160) return "That’s a little too long. Send a shorter answer.";
  if (field === "name" && value.length < 2) return "Enter your full name so the agent knows who to contact.";
  if (field === "phone" && value.replace(/[^0-9]/g, "").length < 5) return "Enter a valid phone number, including the area code.";
  if (field === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return "Enter an email address like you@example.com.";
  if ((field === "preferredLocation" || field === "budget") && value.length < 2) return "Add a little more detail, then try again.";
  return undefined;
}
async function showInterest(ctx: Ctx): Promise<void> {
  setStep(ctx, "interest");
  await ctx.reply("What are you looking to do?", { reply_markup: interestKeyboard });
}
async function showSummary(ctx: Ctx, edit = false): Promise<void> {
  setStep(ctx, "confirming");
  const text = summary(draft(ctx));
  if (edit) await ctx.editMessageText(text, { reply_markup: summaryKeyboard() });
  else await ctx.reply(text, { reply_markup: summaryKeyboard() });
}

composer.callbackQuery("lead:submit", async (ctx) => {
  await ctx.answerCallbackQuery(); clear(ctx); draft(ctx); setStep(ctx, "name");
  await ctx.reply("Tell us a little about the property you need.\n\nWhat’s your name?", forceReply("Your full name"));
});

composer.callbackQuery(/^lead:interest:(Buy|Rent|Sell)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const state = session(ctx);
  if (state.leadEditing === "propertyInterest") {
    draft(ctx).propertyInterest = ctx.match[1]; delete state.leadEditing; await showSummary(ctx); return;
  }
  if (state.leadStep !== "interest") { await ctx.reply("Start a new lead from the menu when you’re ready."); return; }
  draft(ctx).propertyInterest = ctx.match[1]; setStep(ctx, "preferredLocation");
  const prompt = promptFor("preferredLocation"); await ctx.reply(prompt.text, forceReply(prompt.placeholder));
});

composer.callbackQuery(/^lead:edit:(name|phone|email|propertyInterest|preferredLocation|budget)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const field = ctx.match[1] as Field; session(ctx).leadEditing = field;
  if (field === "propertyInterest") { await ctx.reply("Choose the property interest to use.", { reply_markup: interestKeyboard }); return; }
  const prompt = promptFor(field); await ctx.reply(`Update ${fieldLabels[field].toLowerCase()}.\n\n${prompt.text}`, forceReply(prompt.placeholder));
});

composer.callbackQuery("lead:restart", async (ctx) => {
  await ctx.answerCallbackQuery(); clear(ctx); draft(ctx); setStep(ctx, "name");
  await ctx.editMessageText("Let’s start again.");
  await ctx.reply("What’s your name?", forceReply("Your full name"));
});

composer.callbackQuery("lead:confirm", async (ctx) => {
  await ctx.answerCallbackQuery();
  const value = draft(ctx);
  if (!value.name || !value.phone || !value.email || !value.propertyInterest || !value.preferredLocation || !value.budget) {
    await ctx.editMessageText("Some details are missing. Update the lead before saving.", { reply_markup: summaryKeyboard() }); return;
  }
  const lead = await withLeadData(ctx, (data) => {
    const timestamp = now().toISOString();
    const created: Lead = { id: `lead-${data.nextLeadNumber++}`, name: value.name!, phone: value.phone!, email: value.email!, propertyInterest: value.propertyInterest!, preferredLocation: value.preferredLocation!, budget: value.budget!, creationTimestamp: timestamp, status: "New", internalNotes: [], lastUpdated: timestamp };
    data.leads.push(created); return created;
  });
  clear(ctx);
  const adminChatId = (ctx as unknown as { env?: { ADMIN_CHAT_ID?: string } }).env?.ADMIN_CHAT_ID ?? (typeof process === "undefined" ? undefined : process.env.ADMIN_CHAT_ID);
  let confirmation = "Your lead is saved. An agent will be in touch soon.";
  if (!adminChatId) confirmation += "\n\nAgent notifications aren’t set up yet.";
  else {
    try {
      await ctx.api.sendMessage(adminChatId, `New property lead\n\n${lead.name}\n${lead.propertyInterest} · ${lead.preferredLocation}\nBudget: ${lead.budget}`, { reply_markup: inlineKeyboard([[inlineButton("View in bot", `lead:open:${lead.id}`)]]) });
    } catch { confirmation += "\n\nYour lead is saved, but the agent group couldn’t be notified."; }
  }
  await ctx.editMessageText(confirmation);
});

composer.on("message:text", async (ctx, next) => {
  const state = session(ctx);
  if (!state.leadStep || state.leadStep === "interest" || state.leadStep === "confirming") return next();
  if (state.leadExpiresAt && now().getTime() > state.leadExpiresAt) { clear(ctx); await ctx.reply("That lead form expired. Tap Submit lead to start again."); return; }
  const editing = state.leadEditing !== undefined;
  const field = state.leadEditing ?? state.leadStep;
  const value = ctx.message.text.trim(); const problem = valid(field, value);
  if (problem) { await ctx.reply(problem, forceReply(promptFor(field).placeholder)); return; }
  draft(ctx)[field] = value; delete state.leadEditing;
  if (editing) { await showSummary(ctx); return; }
  if (field === "name") { setStep(ctx, "phone"); const prompt = promptFor("phone"); await ctx.reply(prompt.text, forceReply(prompt.placeholder)); }
  else if (field === "phone") { setStep(ctx, "email"); const prompt = promptFor("email"); await ctx.reply(prompt.text, forceReply(prompt.placeholder)); }
  else if (field === "email") await showInterest(ctx);
  else if (field === "preferredLocation") { setStep(ctx, "budget"); const prompt = promptFor("budget"); await ctx.reply(prompt.text, forceReply(prompt.placeholder)); }
  else if (field === "budget") await showSummary(ctx);
  else await showSummary(ctx);
});

export default composer;
