/**
 * Backward-compatible re-export layer over the turbocharged zero-eval STscript engine (`stScript.ts`).
 */

export {
  STSCRIPT_COMMAND_LIST,
  STSCRIPT_TEMPLATES,
  executeStScript,
  parseStScript,
  parseVarAssignment as parseSetVarArgs,
  type ParsedStScriptCommand,
  type StScriptCommandName,
  type StScriptExecutionResult,
  type StScriptHandlers,
} from './stScript';

import {
  STSCRIPT_COMMAND_LIST,
  executeStScript,
  parseStScript,
  type ParsedStScriptCommand,
  type StScriptCommandName,
  type StScriptHandlers,
} from './stScript';

export type SlashCommandName = StScriptCommandName;
export type ParsedSlashCommand = ParsedStScriptCommand;
export type SlashCommandHandlers = StScriptHandlers;

export function parseSlashPipeline(input: string): ParsedSlashCommand[] | null {
  return parseStScript(input);
}

export async function executeSlashPipeline(
  commands: ParsedSlashCommand[],
  handlers: SlashCommandHandlers
): Promise<{ handled: boolean; lastOutput: string }> {
  const res = await executeStScript(commands, handlers);
  return { handled: res.handled, lastOutput: res.lastOutput };
}

export const SLASH_COMMAND_LIST: Array<{ cmd: string; hint: string }> = STSCRIPT_COMMAND_LIST.map(
  ({ cmd, hint }) => ({ cmd, hint })
);
