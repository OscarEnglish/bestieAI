import { PrismaClient } from "@prisma/client";
import {
  processUserTurn,
  processProactiveCheck,
  ProcessUserTurnParams,
  ProcessUserTurnResult,
  ProcessProactiveCheckParams,
  ProcessProactiveCheckResult,
} from "./brain";

// Re-export all Brain components from Sector 2
export * from "./brain";

export interface ProcessChatParams {
  prisma?: PrismaClient;
  userId?: string;
  personaId?: string;
  message?: string;
  messages?: Array<string | { content: string; replyToId?: string | null }>;
  replyToId?: string | null;
}

export type ProcessChatResult = ProcessUserTurnResult;

export interface ProcessInitiationParams {
  prisma?: PrismaClient;
  userId?: string;
  personaId?: string;
}

export type ProcessInitiationResult = ProcessProactiveCheckResult;

/**
 * Backward compatibility wrapper for existing callers.
 * Delegates directly to the modular Brain Sector 2 orchestrator.
 */
export async function processChatMessage(params: ProcessChatParams): Promise<ProcessChatResult> {
  return processUserTurn({
    userId: params.userId,
    personaId: params.personaId,
    message: params.message,
    messages: params.messages,
    replyToId: params.replyToId,
  });
}

/**
 * Backward compatibility wrapper for existing callers.
 * Delegates directly to the modular Brain Sector 2 proactive check.
 */
export async function processChatInitiation(
  params: ProcessInitiationParams
): Promise<ProcessInitiationResult> {
  return processProactiveCheck({
    userId: params.userId,
    personaId: params.personaId,
  });
}
