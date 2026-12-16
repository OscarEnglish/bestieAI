"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  RefreshCw,
  Shield,
  Brain,
  Activity,
  Flame,
  Clock,
  Heart,
  Sparkles,
  Globe,
  GitBranch,
  Cpu,
  Users,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";

interface AdminUserRow {
  id: string;
  email: string;
  username?: string | null;
  name?: string | null;
  createdAt: string;
  _count: { messages: number; memories: number };
}

interface CollectiveUpgradeRow {
  id: string;
  version: number;
  personaName: string;
  category: string;
  title: string;
  lesson: string;
  promptPatch: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  active: boolean;
  syncedToGit: boolean;
  gitCommitSha?: string | null;
  createdAt: string;
}

interface AnonymousPatterns {
  totalUsers: number;
  totalMemories: number;
  feedback: {
    up: number;
    down: number;
    byPersona: Array<{ personaName: string; rating: string; count: number }>;
    tags: Array<{ tag: string | null; rating: string; count: number }>;
  };
}

interface BoundaryRow {
  id: string;
  topic: string;
  flag_color: "RED" | "ORANGE" | "YELLOW" | "GREEN";
  interaction_count: number;
  harmless_streak: number;
  notes?: string | null;
  updatedAt: string;
}

interface RelationshipRow {
  id: string;
  friendship_score: number;
  tier: string;
  current_mood: "NEUTRAL" | "ANNOYED" | "ANGRY";
  cooldown_until: string | null;
  offense_tier: number;
  evolved_persona?: string | null;
  boundaries: BoundaryRow[];
}

interface WorldContextRow {
  id: string;
  topic: string;
  summary: string;
  personaTake: string;
  culturalTrigger?: string | null;
  createdAt: string;
}

interface PersonaTelemetry {
  id: string;
  name: string;
  temperament: string;
  worldContexts?: WorldContextRow[];
  relationshipStates: RelationshipRow[];
}

interface MemoryRow {
  id: string;
  category: string;
  fact: string;
  confidence: number;
  updatedAt: string;
}

interface TelemetryPayload {
  user: { id: string; name: string | null; email: string | null };
  personas: PersonaTelemetry[];
  memories: MemoryRow[];
  timestamp: string;
}

const FLAG_BADGE_COLORS: Record<string, string> = {
  RED: "bg-red-500/15 text-red-400 border-red-500/40",
  ORANGE: "bg-orange-500/15 text-orange-400 border-orange-500/40",
  YELLOW: "bg-yellow-500/15 text-yellow-300 border-yellow-500/40",
  GREEN: "bg-emerald-500/15 text-emerald-400 border-emerald-500/40",
};

const TIER_STEPS = ["Stranger", "Acquaintance", "Casual Friend", "Close Friend", "Bestie"];

export default function AdminTelemetryPage() {
  const [data, setData] = useState<TelemetryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncingPersonaId, setSyncingPersonaId] = useState<string | null>(null);
  const [upgrades, setUpgrades] = useState<CollectiveUpgradeRow[]>([]);
  const [patterns, setPatterns] = useState<AnonymousPatterns | null>(null);
  const [githubConfigured, setGithubConfigured] = useState(false);
  const [evolving, setEvolving] = useState(false);
  const [pushingGit, setPushingGit] = useState(false);
  const [evolveStatus, setEvolveStatus] = useState<string | null>(null);
  const [usersList, setUsersList] = useState<AdminUserRow[]>([]);
  const [usersPage, setUsersPage] = useState(1);
  const [usersTotalPages, setUsersTotalPages] = useState(1);
  const [usersTotalCount, setUsersTotalCount] = useState(0);
  const [usersSearch, setUsersSearch] = useState("");

  const handleSyncWorld = async (personaId: string) => {
    try {
      setSyncingPersonaId(personaId);
      const res = await fetch("/api/world-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personaId }),
      });
      if (res.ok) {
        await loadTelemetry(false);
      }
    } catch (err) {
      console.error("World sync error:", err);
    } finally {
      setSyncingPersonaId(null);
    }
  };

  const loadTelemetry = useCallback(async (isManual = false) => {
    try {
      if (isManual) setRefreshing(true);
      const res = await fetch("/api/admin/telemetry");
      if (!res.ok) throw new Error("Failed to fetch telemetry");
      const json = await res.json();
      setData(json);

      const evoRes = await fetch("/api/brain/evolve");
      if (evoRes.ok) {
        const evoJson = await evoRes.json();
        setUpgrades(evoJson.upgrades || []);
        setPatterns(evoJson.patterns || null);
        setGithubConfigured(Boolean(evoJson.github_configured));
      }

      const usersRes = await fetch(
        `/api/admin/users?page=${usersPage}&pageSize=20&search=${encodeURIComponent(usersSearch)}`
      );
      if (usersRes.ok) {
        const usersJson = await usersRes.json();
        setUsersList(usersJson.users || []);
        setUsersTotalPages(usersJson.totalPages || 1);
        setUsersTotalCount(usersJson.totalUsers || 0);
      }
    } catch (err) {
      console.error("Telemetry error:", err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [usersPage, usersSearch]);

  useEffect(() => {
    loadTelemetry();
    const timer = setInterval(() => loadTelemetry(false), 10000);
    return () => clearInterval(timer);
  }, [loadTelemetry]);

  const handleTriggerEvolution = async () => {
    try {
      setEvolving(true);
      setEvolveStatus(null);
      const res = await fetch("/api/brain/evolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "evolve" }),
      });
      const json = await res.json();
      if (json.created) {
        setEvolveStatus(
          `AI wrote v${json.upgrade?.version}: "${json.upgrade?.title}"${
            json.gitSync?.synced ? ` & pushed to GitHub (${json.gitSync.commitSha})` : ""
          }`
        );
      } else {
        setEvolveStatus(`No new upgrade needed right now (${json.reason || "up to date"}).`);
      }
      await loadTelemetry(false);
    } catch (err: any) {
      setEvolveStatus(err?.message || "Evolution failed.");
    } finally {
      setEvolving(false);
    }
  };

  const handleSyncGithub = async () => {
    try {
      setPushingGit(true);
      setEvolveStatus(null);
      const res = await fetch("/api/brain/evolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync_github" }),
      });
      const json = await res.json();
      if (json.gitSync?.synced) {
        setEvolveStatus(`Synced upgrades to GitHub (${json.gitSync.method}: ${json.gitSync.commitSha})`);
      } else {
        setEvolveStatus(json.gitSync?.error || "GitHub sync failed.");
      }
      await loadTelemetry(false);
    } catch (err: any) {
      setEvolveStatus(err?.message || "GitHub sync error.");
    } finally {
      setPushingGit(false);
    }
  };

  const handleReviewUpgrade = async (id: string, action: "approve" | "reject") => {
    await fetch("/api/brain/evolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, id }),
    });
    setEvolveStatus(action === "approve" ? "Prompt suggestion approved and activated." : "Prompt suggestion rejected.");
    await loadTelemetry(false);
  };

  const handleToggleUpgrade = async (id: string, active: boolean) => {
    await fetch("/api/brain/evolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "toggle", id, active }),
    });
    await loadTelemetry(false);
  };

  const formatCooldown = (cooldownUntil: string | null) => {
    if (!cooldownUntil) return "None";
    const diff = new Date(cooldownUntil).getTime() - Date.now();
    if (diff <= 0) return "Expired";
    const mins = Math.floor(diff / 60000);
    const secs = Math.floor((diff % 60000) / 1000);
    return `${mins}m ${secs}s remaining`;
  };

  return (
    <div className="min-h-screen bg-[#0b0f17] text-zinc-100 p-4 md:p-8 font-sans">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Top Bar */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-white/10">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-300 hover:text-white transition-colors"
              title="Back to Chat"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <h1 className="text-xl font-bold tracking-tight flex items-center gap-2 text-white">
                <Activity className="w-5 h-5 text-purple-400" />
                Bestie AI — Creator Telemetry
              </h1>
              <p className="text-xs text-zinc-400 mt-0.5">
                Live inspection of hidden friendship scores, mood cooldowns, boundary streaks &amp; learned memories.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {data?.timestamp && (
              <span className="text-[11px] text-zinc-500 font-mono">
                Synced {new Date(data.timestamp).toLocaleTimeString()}
              </span>
            )}
            <button
              onClick={() => loadTelemetry(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>
        </header>

        {loading ? (
          <div className="flex flex-col items-center justify-center h-64 text-zinc-400 space-y-2">
            <div className="w-7 h-7 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs">Loading creator telemetry...</p>
          </div>
        ) : !data ? (
          <div className="p-6 rounded-2xl bg-red-950/30 border border-red-500/30 text-red-200 text-sm">
            Failed to load telemetry data.
          </div>
        ) : (
          <>
            {/* Persona Cards */}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {data.personas.map((p) => {
                const rel = p.relationshipStates[0];
                const score = rel?.friendship_score ?? 50;
                const isAngry = rel?.current_mood === "ANGRY";

                return (
                  <div
                    key={p.id}
                    className={`rounded-2xl border p-5 space-y-5 transition-colors ${
                      isAngry
                        ? "bg-red-950/20 border-red-500/30"
                        : "bg-[#121824] border-white/10"
                    }`}
                  >
                    {/* Persona Header */}
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <h2 className="text-lg font-bold text-white">{p.name}</h2>
                          <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                            {rel?.tier || "Acquaintance"}
                          </span>
                          <span
                            className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                              isAngry
                                ? "bg-red-500/20 text-red-300 border-red-500/40 animate-pulse"
                                : "bg-sky-500/15 text-sky-300 border-sky-500/30"
                            }`}
                          >
                            {rel?.current_mood || "NEUTRAL"}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-400 mt-1 line-clamp-2">{p.temperament}</p>
                      </div>
                    </div>

                    {/* Hidden Friendship Score Bar */}
                    <div className="space-y-2 bg-black/25 p-3.5 rounded-xl border border-white/5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-zinc-300 flex items-center gap-1.5">
                          <Heart className="w-3.5 h-3.5 text-rose-400" />
                          Hidden Friendship Score
                        </span>
                        <span className="font-mono font-bold text-emerald-400">{score} / 100</span>
                      </div>

                      <div className="w-full h-2.5 rounded-full bg-zinc-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-sky-500 via-emerald-400 to-rose-400 transition-all duration-500"
                          style={{ width: `${Math.max(0, Math.min(100, score))}%` }}
                        />
                      </div>

                      <div className="flex justify-between text-[10px] text-zinc-500 pt-0.5">
                        {TIER_STEPS.map((step) => (
                          <span
                            key={step}
                            className={
                              rel?.tier === step ? "text-emerald-400 font-semibold" : ""
                            }
                          >
                            {step}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Cooldown & Offense Telemetry */}
                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div className="p-3 rounded-xl bg-black/25 border border-white/5">
                        <span className="text-zinc-500 flex items-center gap-1 text-[11px]">
                          <Clock className="w-3 h-3" /> Active Cooldown
                        </span>
                        <p className="font-mono font-semibold text-zinc-200 mt-1">
                          {formatCooldown(rel?.cooldown_until ?? null)}
                        </p>
                      </div>
                      <div className="p-3 rounded-xl bg-black/25 border border-white/5">
                        <span className="text-zinc-500 flex items-center gap-1 text-[11px]">
                          <Flame className="w-3 h-3 text-orange-400" /> Offense Tier
                        </span>
                        <p className="font-mono font-semibold text-zinc-200 mt-1">
                          Tier {rel?.offense_tier ?? 0}
                        </p>
                      </div>
                    </div>

                    {/* Dynamic Boundary Table */}
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                        <Shield className="w-3.5 h-3.5 text-emerald-400" />
                        Dynamic Boundaries (RED → ORANGE → YELLOW → GREEN)
                      </h3>

                      {!rel?.boundaries || rel.boundaries.length === 0 ? (
                        <p className="text-xs text-zinc-500 italic">No boundaries configured.</p>
                      ) : (
                        <div className="overflow-x-auto rounded-xl border border-white/10">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-white/5 text-zinc-400 text-[11px]">
                              <tr>
                                <th className="px-3 py-2">Topic</th>
                                <th className="px-3 py-2">Flag</th>
                                <th className="px-3 py-2">Harmless Streak</th>
                                <th className="px-3 py-2">Hits</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-white/5">
                              {rel.boundaries.map((b) => (
                                <tr key={b.id} className="hover:bg-white/[0.02]">
                                  <td className="px-3 py-2 text-zinc-200 font-medium">
                                    {b.topic}
                                  </td>
                                  <td className="px-3 py-2">
                                    <span
                                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                        FLAG_BADGE_COLORS[b.flag_color] || FLAG_BADGE_COLORS.GREEN
                                      }`}
                                    >
                                      {b.flag_color}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 font-mono text-zinc-300">
                                    {b.harmless_streak} / 3
                                  </td>
                                  <td className="px-3 py-2 font-mono text-zinc-400">
                                    {b.interaction_count}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    {/* Stage 5: Live World & Cultural Context */}
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                          <Globe className="w-3.5 h-3.5 text-cyan-400" />
                          World &amp; Cultural Feed ({p.worldContexts?.length || 0})
                        </h3>
                        <button
                          onClick={() => handleSyncWorld(p.id)}
                          disabled={syncingPersonaId === p.id}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 transition-colors disabled:opacity-50"
                        >
                          <Globe className={`w-3 h-3 ${syncingPersonaId === p.id ? "animate-spin" : ""}`} />
                          <span>{syncingPersonaId === p.id ? "Syncing..." : "Sync World Feed"}</span>
                        </button>
                      </div>

                      {!p.worldContexts || p.worldContexts.length === 0 ? (
                        <p className="text-xs text-zinc-500 italic">
                          No world topics ingested yet. Click &quot;Sync World Feed&quot; to fetch trending cultural context.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {p.worldContexts.map((w) => (
                            <div
                              key={w.id}
                              className="p-3 rounded-xl bg-black/25 border border-white/5 space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-semibold text-cyan-300">{w.topic}</span>
                                {w.culturalTrigger && (
                                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-yellow-500/15 text-yellow-300 border border-yellow-500/30">
                                    Trigger: {w.culturalTrigger}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-zinc-400">{w.summary}</p>
                              <p className="text-xs text-zinc-200 italic pt-0.5">
                                &ldquo;{w.personaTake}&rdquo;
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </section>

            {/* Collective Self-Reprogramming & GitHub Evolution */}
            <section className="rounded-2xl bg-[#121824] border border-white/10 p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-white flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-purple-400" />
                    Collective Self-Reprogramming &amp; GitHub Evolution ({upgrades.length})
                  </h2>
                  <p className="text-[11px] text-zinc-400 mt-0.5">
                    AI-1 &amp; AI-2 reflect on anonymized experiences across users, rewrite their own live conversation rules, and store upgrades in GitHub.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleTriggerEvolution}
                    disabled={evolving}
                    className="px-3 py-1.5 rounded-xl bg-purple-500/20 hover:bg-purple-500/30 border border-purple-500/40 text-purple-200 text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Sparkles className={`w-3.5 h-3.5 ${evolving ? "animate-spin" : ""}`} />
                    {evolving ? "Evolving..." : "Self-Reprogram Now"}
                  </button>
                  <button
                    onClick={handleSyncGithub}
                    disabled={pushingGit}
                    className="px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <GitBranch className={`w-3.5 h-3.5 ${pushingGit ? "animate-pulse" : ""}`} />
                    {pushingGit ? "Pushing..." : "Push Upgrades to GitHub"}
                  </button>
                </div>
              </div>

              {evolveStatus && (
                <div className="p-2.5 rounded-xl bg-black/30 border border-white/10 text-xs text-zinc-200">
                  {evolveStatus}
                </div>
              )}

              {!githubConfigured && (
                <div className="p-2.5 rounded-xl bg-amber-950/30 border border-amber-500/30 text-[11px] text-amber-200">
                  Note: <code className="font-mono">GITHUB_TOKEN</code> is not set in environment variables. Locally it uses your git CLI; on cloud deployments (Vercel/Render), add <code className="font-mono">GITHUB_TOKEN</code> to auto-commit AI upgrades to GitHub.
                </div>
              )}

              {patterns && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="p-3 rounded-xl bg-black/25 border border-white/5">
                    <div className="text-[10px] uppercase text-zinc-500">Total Users</div>
                    <div className="text-lg font-bold text-white">{patterns.totalUsers}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-black/25 border border-white/5">
                    <div className="text-[10px] uppercase text-zinc-500">Stored Memories</div>
                    <div className="text-lg font-bold text-emerald-300">{patterns.totalMemories}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-black/25 border border-white/5">
                    <div className="text-[10px] uppercase text-zinc-500">Thumbs Up</div>
                    <div className="text-lg font-bold text-emerald-400">{patterns.feedback.up}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-black/25 border border-white/5">
                    <div className="text-[10px] uppercase text-zinc-500">Thumbs Down</div>
                    <div className="text-lg font-bold text-red-400">{patterns.feedback.down}</div>
                  </div>
                </div>
              )}

              {upgrades.length === 0 ? (
                <div className="py-6 text-center text-xs text-zinc-500">
                  No suggested prompt changes yet. Click &ldquo;Self-Reprogram Now&rdquo; to generate suggestions for your approval.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {upgrades.map((u) => (
                    <div
                      key={u.id}
                      className={`p-3.5 rounded-xl border space-y-2 ${
                        u.active
                          ? "bg-black/30 border-purple-500/30"
                          : "bg-black/15 border-white/5 opacity-75"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30">
                            v{u.version} • {u.personaName}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                              u.status === "APPROVED"
                                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                                : u.status === "REJECTED"
                                ? "bg-red-500/15 text-red-300 border-red-500/30"
                                : "bg-amber-500/15 text-amber-300 border-amber-500/30"
                            }`}
                          >
                            {u.status || (u.active ? "APPROVED" : "PENDING")}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => handleReviewUpgrade(u.id, "approve")}
                            className="text-[10px] px-2 py-0.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/30"
                          >
                            Approve
                          </button>
                          <button
                            onClick={() => handleReviewUpgrade(u.id, "reject")}
                            className="text-[10px] px-2 py-0.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-300 border border-red-500/30"
                          >
                            Reject
                          </button>
                          <button
                            onClick={() => handleToggleUpgrade(u.id, !u.active)}
                            className="text-[10px] px-2 py-0.5 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300"
                          >
                            {u.active ? "Disable" : "Enable"}
                          </button>
                        </div>
                      </div>
                      <div className="text-xs font-semibold text-white">{u.title}</div>
                      <p className="text-[11px] text-zinc-400">{u.lesson}</p>
                      <div className="p-2 rounded-lg bg-purple-950/25 border border-purple-500/20 text-[11px] text-purple-200 font-mono">
                        {u.promptPatch}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Admin-Only Paginated Users List */}
            <section className="rounded-2xl bg-[#121824] border border-white/10 p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-white flex items-center gap-2">
                    <Users className="w-4 h-4 text-sky-400" />
                    All Users ({usersTotalCount})
                  </h2>
                  <p className="text-[11px] text-zinc-400 mt-0.5">
                    Admin-only directory with pagination (20 per page). Private messages are hidden.
                  </p>
                </div>
                <input
                  type="text"
                  value={usersSearch}
                  onChange={(e) => {
                    setUsersPage(1);
                    setUsersSearch(e.target.value);
                  }}
                  placeholder="Search nickname or email..."
                  className="bg-black/30 border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white placeholder-zinc-500 outline-none focus:border-sky-400/60"
                />
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 text-zinc-400">
                      <th className="py-2 pr-3">Nickname</th>
                      <th className="py-2 pr-3">Email</th>
                      <th className="py-2 pr-3">Messages</th>
                      <th className="py-2 pr-3">Memories</th>
                      <th className="py-2">Joined</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {usersList.map((u) => (
                      <tr key={u.id} className="hover:bg-white/[0.02]">
                        <td className="py-2.5 pr-3 font-medium text-white">
                          {u.username || u.name || "—"}
                        </td>
                        <td className="py-2.5 pr-3 text-zinc-300">{u.email}</td>
                        <td className="py-2.5 pr-3 text-zinc-300">{u._count.messages}</td>
                        <td className="py-2.5 pr-3 text-emerald-300">{u._count.memories}</td>
                        <td className="py-2.5 text-zinc-500">
                          {new Date(u.createdAt).toLocaleDateString()}
                        </td>
                      </tr>
                    ))}
                    {usersList.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-zinc-500">
                          No users found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-white/10 text-xs text-zinc-400">
                <span>
                  Page {usersPage} of {usersTotalPages} ({usersTotalCount} total users)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={usersPage <= 1}
                    onClick={() => setUsersPage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-40 flex items-center gap-1"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={usersPage >= usersTotalPages}
                    onClick={() => setUsersPage((p) => Math.min(usersTotalPages, p + 1))}
                    className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-40 flex items-center gap-1"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </section>

            {/* UserMemory Log */}
            <section className="rounded-2xl bg-[#121824] border border-white/10 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <Brain className="w-4 h-4 text-emerald-400" />
                  UserMemory Log ({data.memories.length} Stored Facts)
                </h2>
                <span className="text-[11px] text-zinc-500 flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-emerald-400" />
                  Bidirectional Learn / Unlearn
                </span>
              </div>

              {data.memories.length === 0 ? (
                <div className="py-8 text-center text-xs text-zinc-500">
                  No UserMemory facts recorded yet. Chat with AI-1 or AI-2 to build organic memory.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {data.memories.map((m) => (
                    <div
                      key={m.id}
                      className="p-3 rounded-xl bg-black/25 border border-white/5 flex flex-col gap-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                          {m.category}
                        </span>
                        <span className="text-[10px] font-mono text-zinc-500">
                          {Math.round(m.confidence * 100)}% •{" "}
                          {new Date(m.updatedAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-200 mt-1">{m.fact}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
