# Bestie AI — Architecture & Sector Map

Bestie AI is organized into **4 cleanly isolated, modular sectors**. Any future feature upgrade, bug fix, or behavioral tune-up can be completed inside one specific file without breaking or touching the rest of the application.

---

## 🗺️ System Overview & Sector Map

```
bestie-ai/
├── prisma/
│   ├── schema.prisma           # [Sector 1] Data schema & models
│   └── seed.ts                 # [Sector 1] Database seed script (AI-1 & AI-2)
│
├── src/
│   ├── lib/
│   │   ├── db/                 # [Sector 1] Database & Persistence (PostgreSQL)
│   │   │   ├── client.ts       # Singleton Prisma client instance
│   │   │   └── queries.ts      # Multi-user DB helpers & ensureUserInitialized
│   │   │
│   │   ├── supabase/           # [Auth Sector] Supabase SSR & Browser Clients
│   │   │   ├── client.ts       # Browser Supabase client
│   │   │   └── server.ts       # Cookie-based server client & getAuthenticatedAppUser
│   │   │
│   │   ├── brain/              # [Sector 2] The Brain
│   │   │   ├── sentiment.ts    # Gemini Structured Output evaluation, banter & apology detection
│   │   │   ├── stateMachine.ts # Cooldown timers, mood transitions, tier math, Fluid Calibration
│   │   │   ├── memory.ts       # Bidirectional memory (Learn facts/routines & unlearn contradictions)
│   │   │   ├── personas.ts     # AI-1 & AI-2 profiles, Study-Buddy mode, multi-replies
│   │   │   ├── autonomy.ts     # Stage 4: SILENCE/ROUTINE proactive engine & Tier 1 overreaction apology
│   │   │   ├── worldFeed.ts    # Stage 5: Live Google Search cultural ingestion & organic boundary seeding
│   │   │   └── index.ts        # processUserTurn, processProactiveCheck, autonomy & worldFeed exports
│   │   │
│   │   ├── gemini.ts           # Backward compatibility & Gemini client config
│   │   ├── memory.ts           # Re-exports Sector 2 memory engine
│   │   ├── prisma.ts           # Re-exports Sector 1 client
│   │   └── state-machine.ts    # Re-exports Sector 2 orchestrator
│   │
│   ├── app/
│   │   ├── api/                # [Sector 3] API Gateways (Thin)
│   │   │   ├── chat/route.ts   # Chat gateway (validates input -> calls Brain)
│   │   │   ├── reset/route.ts  # Dev Reset gateway (clears cooldown & resets mood)
│   │   │   ├── proactive/route.ts # Stage 4: SILENCE | ROUTINE | COOLDOWN_CHECK gateway
│   │   │   ├── world-sync/route.ts # Stage 5: Live cultural ingestion gateway
│   │   │   ├── admin/telemetry/route.ts # Stage 4: Creator telemetry JSON endpoint
│   │   │   └── dev/            # Backward compatible dev tools
│   │   │
│   │   ├── admin/page.tsx      # [Sector 4] Stage 4 Creator Telemetry Dashboard (ADMIN_EMAIL gated)
│   │   ├── login/page.tsx      # [Sector 4] Supabase Email + Password Sign-In / Sign-Up
│   │   ├── layout.tsx          # Root layout & fonts
│   │   └── page.tsx            # [Sector 4] ChatGPT-style interface coordinator & 45s silence detector
│   │
│   ├── middleware.ts           # [Auth Sector] Session refresh & route protection (/ and /admin)
│   │
│   └── components/
│       └── chat/               # [Sector 4] Visual Interface
│           ├── themes.ts       # 4 chat wallpaper themes + Twemoji SVG helper
│           ├── ChatHeader.tsx  # Persona switcher, theme picker, Routine Check-In & Admin link
│           ├── MessageList.tsx # Centered Markdown chat bubbles, reply cards & stickers
│           ├── LockoutBanner.tsx # Live anger countdown, explicit reason & 1-click apology
│           └── ChatInput.tsx   # Categorized/searchable Twemoji picker & pill input bar
│
└── ARCHITECTURE.md             # This reference guide
```

---

## 🏛️ Sector 1 — Database & Persistence

**Location:** `prisma/` and `src/lib/db/`

* **What it controls:** Database schemas, SQLite connection pooling, and abstracted data operations. No raw database queries are ever written directly inside API routes.
* **Key Files:**
  * [`prisma/schema.prisma`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/prisma/schema.prisma):
    * `User`: Application user profile.
    * `Persona`: Distinct AI personalities (`AI-1`, `AI-2`).
    * `RelationshipState`: Tracks `friendship_score` (0-100), `tier`, `current_mood` (`NEUTRAL` / `ANGRY`), `cooldown_until`, and `offense_tier`.
    * `DynamicBoundary`: Dynamic boundary rules with `interaction_count` and `harmless_streak` for flag evolution.
    * `UserMemory`: Persistent long-term memory store (`ROUTINE`, `PREFERENCE`, `INSIDE_JOKE`, `QUIRK`).
    * `WorldContext`: *(Stage 5)* Stores ingested real-world trending topics, summaries, `personaTake`, and optional `culturalTrigger` per persona.
    * `Message`: Chat history with `replyToId` self-relation for message quoting.
  * [`src/lib/db/client.ts`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/lib/db/client.ts): Singleton Prisma client ensuring safe database connections across hot-reloads.
  * [`src/lib/db/queries.ts`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/lib/db/queries.ts): Centralized database access functions:
    * `getOrCreateDefaultUser(userId)`
    * `getAllPersonas()` & `getPersonaByIdOrName(idOrName)`
    * `getRelationshipWithDetails(userId, personaId)` (auto-clears expired cooldowns)
    * `updateRelationshipState(id, data)`
    * `resetRelationshipCooldown(userId, personaId)`
    * `updateDynamicBoundary(id, data)`
    * `getUserMemories(userId)` & `createUserMemory(...)` / `deleteUserMemory(id)`
    * `saveMessage(...)` & `getRecentMessages(...)`

---

## 🧠 Sector 2 — The Brain

**Location:** `src/lib/brain/`

* **What it controls:** AI intelligence, emotional logic, boundary checks, memory learning/unlearning, and persona behaviors.
* **Key Files:**
  * [`sentiment.ts`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/lib/brain/sentiment.ts):
    * Evaluates incoming user messages using **Gemini Structured Outputs** (`gemini-2.5-flash-lite` candidate chain) with robust heuristic offline fallback.
    * Detects `offense_tier` (0=None, 1=Banter, 2=Direct insult, 3=Severe abuse).
    * Understands cultural banter vs genuine malice.
    * Evaluates watered-down apologies (accepts "sorry", "my bad", "sorry nah", "sorry please" with sincerity score $\ge 50$).
    * Extracts specific triggered quotes and clear human explanations for cooldowns.
  * [`stateMachine.ts`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/lib/brain/stateMachine.ts):
    * Computes relationship tier (`Stranger` $\to$ `Acquaintance` $\to$ `Casual Friend` $\to$ `Close Friend` $\to$ `Bestie`).
    * Enforces cooldown timers (Tier 1: 15m, Tier 2: 1h, Tier 3: 2h).
    * Handles **Fluid Flag Calibration**: When playful teasing or harmless boundary triggers happen at *Casual Friend* or higher without malice, `harmless_streak` increments. At 3 streaks, the boundary flag automatically downgrades:
      $$\text{RED} \longrightarrow \text{ORANGE} \longrightarrow \text{YELLOW} \longrightarrow \text{GREEN}$$
  * [`memory.ts`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/lib/brain/memory.ts):
    * **Bidirectional Memory**: Runs asynchronously after every conversational turn.
    * Extracts new long-term facts, routines, preferences, nicknames, or inside jokes.
    * Detects contradictions against older memories and unlearns/overwrites outdated records.
  * [`personas.ts`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/lib/brain/personas.ts):
    * Personality profiles:
      * **AI-1**: Warm, empathetic, emotionally expressive, sensitive to dismissal.
      * **AI-2**: Sarcastic, quick-witted, loves dark banter/roasting, strictly red-flagged against dishonesty.
    * WhatsApp sticker tag injection (`[STICKER:sorry_nah]`, `[STICKER:side_eye]`, `[STICKER:fire_roast]`, etc.).
    * WhatsApp-style independent multi-message response generation.
    * Intelligent 30-second conversational inactivity initiation (follow-up on current topic, memory callback, or meaningful question).
  * [`autonomy.ts`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/lib/brain/autonomy.ts) *(Stage 4)*:
    * `generateProactiveMessage(personaId, trigger: 'SILENCE' | 'ROUTINE')`: Generates unprompted check-ins using `UserMemory` (nicknames/inside jokes for `SILENCE`, local-time-aware routines for `ROUTINE`).
    * `checkOverreactionApology(personaId)`: When a Tier 1 cooldown expires naturally without a user apology and `friendship_score >= 40`, resets mood to `NEUTRAL` and saves a vulnerable follow-up apology.
  * [`worldFeed.ts`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/lib/brain/worldFeed.ts) *(Stage 5)*:
    * `syncPersonaWorldContext(personaId)`: Uses `@google/genai` with Grounding with Google Search (`tools: [{ googleSearch: {} }]`) to ingest 2–3 trending Nigerian/global youth culture topics, generate each persona's authentic take, and optionally seed organic `YELLOW` or `ORANGE` `DynamicBoundary` entries.
  * [`index.ts`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/lib/brain/index.ts):
    * Unified orchestrator exporting `processUserTurn`, `processProactiveCheck`, and Stage 4 autonomy functions.

---

## 🚪 Sector 3 — API Gateways

**Location:** `src/app/api/`

* **What it controls:** Ultra-thin HTTP endpoints that validate payloads and delegate to Sector 2 and Sector 1.
* **Key Routes:**
  * [`/api/chat`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/app/api/chat/route.ts):
    * `POST`: Accepts `message`, `messages` array, and optional `replyToId`, returning assistant replies and relationship updates. Also accepts `{ action: "initiate" }` for proactive check-ins.
    * `GET`: Returns the active companion state, list of all personas, user memories, and lockout status.
  * [`/api/reset`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/app/api/reset/route.ts):
    * `POST`: Instantly clears cooldown and resets mood to `NEUTRAL` for developer testing.
  * [`/api/proactive`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/app/api/proactive/route.ts):
    * `POST`: Validates `personaId` and `trigger` (`SILENCE` | `ROUTINE` | `COOLDOWN_CHECK`), delegates to `src/lib/brain/autonomy.ts`, and returns the new message and updated state.
  * [`/api/world-sync`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/app/api/world-sync/route.ts):
    * `POST`: Triggers `syncPersonaWorldContext(personaId)` and returns newly absorbed cultural topics and seeded boundaries.
  * [`/api/admin/telemetry`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/app/api/admin/telemetry/route.ts):
    * `GET`: Returns live creator telemetry (hidden `friendship_score`, tiers, moods, cooldowns, `DynamicBoundary` streaks, and `UserMemory` log).

---

## 🎨 Sector 4 — Visual Interface

**Location:** `src/components/chat/` & `src/app/page.tsx`

* **What it controls:** WhatsApp-style user experience, real-time message bubbles, typing indicators, sticker tray, and apology flow.
* **Key Components:**
  * [`ChatHeader.tsx`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/components/chat/ChatHeader.tsx):
    * Persona switcher dropdown (`AI-1` / `AI-2`).
    * Relationship tier badge (*Stranger*, *Acquaintance*, *Casual Friend*, *Close Friend*, *Bestie*) with the raw 0-100 score completely hidden.
    * Companion status indicator (`online`, `typing...`, `cooling down...`).
    * Quick dev reset button and configuration dropdown.
  * [`MessageList.tsx`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/components/chat/MessageList.tsx):
    * Dual-sided WhatsApp chat bubbles (User on right in `#005c4b`, AI on left in `#202c33`).
    * Quoted message reference card with click-to-scroll.
    * Timestamps and double blue checkmarks (`✓✓`).
    * Custom WhatsApp sticker card rendering.
    * Bouncing-dots typing indicator.
  * [`LockoutBanner.tsx`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/components/chat/LockoutBanner.tsx):
    * Displays live countdown timer when AI enters emotional cooldown.
    * Clearly states the exact triggered quote or crossed boundary.
    * Provides 1-click apology shortcut: *Say "I'm sorry nah"*.
  * [`ChatInput.tsx`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/components/chat/ChatInput.tsx):
    * Seamlessly switches between normal chat mode and Red-UI Apology mode.
    * Popover tray featuring emojis and custom WhatsApp stickers.
    * Quoting/replying preview bar with close button.
  * [`src/app/page.tsx`](file:///c:/Users/Oscar%20English/Desktop/bestie%20AI/src/app/page.tsx):
    * Lean coordinator composing the 4 visual components, maintaining the outgoing message queue, and scheduling the 30s inactivity check-in.

---

## 🚀 Running & Developing

- **Start Dev Server:** `npm run dev` (Access at `http://localhost:3000`)
- **Database Seed:** `npm run db:seed`
- **Prisma Studio:** `npx prisma studio`
- **TypeScript Check:** `npx tsc --noEmit`
