"use client";

import React, { useState } from "react";
import {
  RotateCcw,
  Bot,
  Brain,
  Key,
  MoreVertical,
  Sliders,
  Radio,
  ChevronDown,
} from "lucide-react";

export interface PersonaInfo {
  id: string;
  name: string;
  temperament: string;
}

export interface ChatHeaderProps {
  persona: PersonaInfo | null;
  allPersonas: PersonaInfo[];
  onSelectPersona: (persona: PersonaInfo) => void;
  tier: string;
  mood: "NEUTRAL" | "ANNOYED" | "ANGRY";
  isTyping: boolean;
  isLocked: boolean;
  hasGeminiKey: boolean;
  onReset: () => void;
  resetting: boolean;
  onOpenMemories: () => void;
  onOpenKeyModal: () => void;
  memoriesCount: number;
}

export function ChatHeader({
  persona,
  allPersonas,
  onSelectPersona,
  tier,
  mood,
  isTyping,
  isLocked,
  hasGeminiKey,
  onReset,
  resetting,
  onOpenMemories,
  onOpenKeyModal,
  memoriesCount,
}: ChatHeaderProps) {
  const [showMenu, setShowMenu] = useState(false);
  const isAngry = mood === "ANGRY";

  return (
    <header className="h-16 px-4 bg-[#202c33] border-b border-[#2a3942] flex items-center justify-between z-20 shrink-0">
      {/* Left: Avatar, Name & Status */}
      <div className="flex items-center gap-3">
        <div className="relative">
          <div
            className={`w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm shadow-md transition-colors ${
              isAngry
                ? "bg-red-700 text-white ring-2 ring-red-500 animate-pulse"
                : "bg-emerald-600 text-white"
            }`}
          >
            {persona?.name ? persona.name.substring(0, 2) : "AI"}
          </div>
          <span
            className={`absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 border-[#202c33] ${
              isAngry ? "bg-red-500" : "bg-emerald-400"
            }`}
          />
        </div>

        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-sm font-semibold text-[#e9edef] leading-tight">
              {persona?.name || "Bestie AI"}
            </h1>

            {/* Persona Switcher Quick Dropdown */}
            {allPersonas.length > 1 && (
              <div className="relative group">
                <select
                  value={persona?.id || ""}
                  onChange={(e) => {
                    const next = allPersonas.find((p) => p.id === e.target.value);
                    if (next) onSelectPersona(next);
                  }}
                  className="appearance-none bg-[#111b21] hover:bg-[#2a3942] text-[11px] font-medium text-emerald-400 border border-emerald-500/30 rounded px-2 py-0.5 pr-4 cursor-pointer outline-none transition-colors"
                  title="Switch Persona"
                >
                  {allPersonas.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-2.5 h-2.5 text-emerald-400 absolute right-1 top-1.5 pointer-events-none" />
              </div>
            )}

            {/* Tier Badge (Strictly tier text, numeric score is completely hidden) */}
            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-950/70 border border-emerald-500/40 text-emerald-300">
              {tier}
            </span>
          </div>

          <p className="text-xs text-[#8696a0] leading-none mt-0.5">
            {isAngry
              ? "angry • cooling down..."
              : isTyping
              ? "typing..."
              : isLocked
              ? "locked out"
              : "online"}
          </p>
        </div>
      </div>

      {/* Right: Actions & Tools */}
      <div className="flex items-center gap-1.5 relative">
        {!hasGeminiKey && (
          <button
            onClick={onOpenKeyModal}
            className="hidden sm:flex items-center gap-1 text-[11px] font-medium text-amber-300 bg-amber-950/60 border border-amber-500/50 px-2 py-1 rounded-lg hover:bg-amber-900/60 transition-colors"
          >
            <Key className="w-3.5 h-3.5 text-amber-400" />
            <span>Set Gemini Key</span>
          </button>
        )}

        {/* Quick Dev Reset Button */}
        <button
          onClick={onReset}
          disabled={resetting}
          title="Dev Reset (Clear Cooldown & Reset Mood)"
          className="p-2 rounded-full text-[#aebac1] hover:text-[#e9edef] hover:bg-[#374248] transition-colors"
        >
          <RotateCcw className={`w-4 h-4 text-red-400 ${resetting ? "animate-spin" : ""}`} />
        </button>

        {/* More Menu Toggle */}
        <button
          onClick={() => setShowMenu((prev) => !prev)}
          className="p-2 rounded-full text-[#aebac1] hover:text-[#e9edef] hover:bg-[#374248] transition-colors"
          title="Settings & Tools"
        >
          <MoreVertical className="w-5 h-5" />
        </button>

        {/* Dropdown Menu */}
        {showMenu && (
          <div className="absolute right-0 top-12 w-60 bg-[#233138] border border-[#2a3942] rounded-xl shadow-2xl py-2 z-50 animate-in fade-in zoom-in-95 duration-150">
            <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8696a0] border-b border-[#2a3942]">
              Bestie AI Options
            </div>

            {/* Persona Switcher */}
            {allPersonas.length > 1 && (
              <div className="px-3 py-2 border-b border-[#2a3942]">
                <label className="text-xs text-[#8696a0] block mb-1">Switch Persona:</label>
                <select
                  value={persona?.id || ""}
                  onChange={(e) => {
                    const nextP = allPersonas.find((p) => p.id === e.target.value);
                    if (nextP) {
                      onSelectPersona(nextP);
                      setShowMenu(false);
                    }
                  }}
                  className="w-full text-xs font-semibold text-[#e9edef] bg-[#111b21] border border-[#2a3942] rounded-lg px-2 py-1.5 outline-none cursor-pointer"
                >
                  {allPersonas.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Dev Reset */}
            <button
              onClick={() => {
                onReset();
                setShowMenu(false);
              }}
              disabled={resetting}
              className="w-full px-3 py-2 text-left text-xs text-[#e9edef] hover:bg-[#111b21] flex items-center gap-2.5 transition-colors"
            >
              <RotateCcw className={`w-4 h-4 text-red-400 ${resetting ? "animate-spin" : ""}`} />
              <span>Dev Reset (Clear Cooldown)</span>
            </button>

            {/* Learned Memories */}
            <button
              onClick={() => {
                onOpenMemories();
                setShowMenu(false);
              }}
              className="w-full px-3 py-2 text-left text-xs text-[#e9edef] hover:bg-[#111b21] flex items-center gap-2.5 transition-colors"
            >
              <Brain className="w-4 h-4 text-emerald-400" />
              <span>View Learned Memories ({memoriesCount})</span>
            </button>

            {/* Gemini API Key */}
            <button
              onClick={() => {
                onOpenKeyModal();
                setShowMenu(false);
              }}
              className="w-full px-3 py-2 text-left text-xs text-[#e9edef] hover:bg-[#111b21] flex items-center gap-2.5 transition-colors"
            >
              <Key className="w-4 h-4 text-amber-400" />
              <span>Configure Gemini API Key</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
