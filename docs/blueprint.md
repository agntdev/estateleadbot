# Real Estate Lead Manager — Bot specification

**Archetype:** crm

**Voice:** professional and concise — write every user-facing message, button label, error, and empty state in this voice.

A public Telegram bot that collects property leads via a guided form, stores them for management, and notifies an agents' group when new leads arrive. Agents can view, edit, assign, and track lead status within the bot with activity logging.

> This is the complete contract for the bot. Implement EVERY entry point, flow, feature, integration, and edge case below. The completeness review checks the bot against this document after each build pass.

## Primary audience

- Public users (property buyers, renters, sellers)
- Real estate agents (internal team)

## Success criteria

- Leads are collected and stored with all required fields
- Agents receive notifications in their group chat when new leads are submitted
- Agents can update lead status, add notes, and reassign leads via in-bot interface

## Entry points

Every feature must be reachable from the bot's command/button surface (button-first; only /start and /help are slash commands).

- **/start** (command, actor: user, command: /start) — Open main menu with lead submission option
- **Submit lead** (button, actor: user, callback: lead:submit) — Initiates guided lead submission form
  - inputs: Name, Phone, Email, Property interest, Location, Budget
  - outputs: Lead confirmation summary, Notification to agents group
- **/leads** (command, actor: agent, command: /leads) — Lists leads with filters (all/unassigned/mine)
  - inputs: Filter selection
  - outputs: Lead list with details

## Flows

### Lead submission
_Trigger:_ /start or 'Submit lead' button

1. Display purpose message
2. Collect name via ForceReply
3. Collect phone via ForceReply
4. Collect email via ForceReply
5. Collect property interest via inline buttons
6. Collect location via ForceReply
7. Collect budget via ForceReply
8. Show confirmation summary with edit buttons
9. Save lead and notify agents group

_Data touched:_ Lead

### Lead management
_Trigger:_ /leads

1. Show lead list with filters
2. Display selected lead details
3. Show action buttons (Add note/Change status/Edit/Assign)
4. Execute selected action with inline editing
5. Log activity with agent and timestamp

_Data touched:_ Lead, Agent, Activity log

## Owner-supplied settings

The OWNER provides these; they are collected in chat and injected into the environment at deploy. Read each one from the environment where it is used (`env.<KEY>` on Workers). Do NOT invent your own way of learning the value, do NOT ask for it in a bot message, and do NOT hardcode a default.

- **ADMIN_CHAT_ID** — Where new leads are announced to agents
  - this is the OWNER's own chat id; the platform already knows it. Read `ADMIN_CHAT_ID` — never ask a user, never treat whoever writes first as the admin.
  - may be UNSET at runtime: the bot must still start, and the feature needing ADMIN_CHAT_ID must say so plainly instead of failing.

Your behavioral specs run WITHOUT these values, so no spec may depend on one.

## Data entities

Durable data (must survive a restart) uses the toolkit's persistent store, never in-memory maps.

An entity that merely NAMES an owner-supplied setting above (an admin chat, an API account) is not something to store or discover — read it from the environment.

- **Lead** _(retention: persistent)_ — Property lead information and status
  - fields: name, phone, email, property_interest, preferred_location, budget, creation_timestamp, assigned_agent, status, internal_notes, last_updated
- **Agent** _(retention: persistent)_ — Agent information for lead management
  - fields: telegram_user_id, display_name, role
- **Activity log** _(retention: persistent)_ — Record of lead modifications and assignments
  - fields: action_type, lead_id, agent_id, timestamp, details

## Integrations

- **Telegram** (required) — Bot API messaging and group notifications
Call external APIs against their real contract (correct endpoints, ids, params); credentials from env. Do not fake responses.

## Owner controls

- ADMIN_CHAT_ID (group chat for lead notifications)

## Notifications

- New lead notification posted to agents' group chat with lead summary and 'View in bot' button

## Permissions & privacy

- Public users can submit leads without authentication
- Agent actions require access to persistent lead data
- No phone verification or consent prompts implemented

## Edge cases

- User abandons lead submission mid-flow
- Agent tries to edit a non-existent lead
- Invalid ADMIN_CHAT_ID provided by owner

## Required tests

- End-to-end lead submission with confirmation and group notification
- Agent can filter leads and update status/notes/assignments
- Activity log records all changes with timestamps

## Assumptions

- Default status options are New, Contacted, Hot, Cold
- Leads persist permanently until manually deleted
- Notifications go to a single group chat as specified
- Form confirmation prevents obvious typos
