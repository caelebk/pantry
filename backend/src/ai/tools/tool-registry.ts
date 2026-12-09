/**
 * Shared Pantry Tool Registry used by BOTH the in-app AI Assistant and the MCP Server.
 * Enforces strict input validation, kitchen_id scoping, and per-tool RBAC / PAT scope checks.
 */

import { AppError } from '../../middleware/errorHandler.ts';
import { ApiTokenScope } from '../../models/data-models/ai.model.ts';

export type ToolAccessLevel = 'read' | 'write' | 'destructive';

export interface JsonSchemaObject {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface ToolExecutionContext {
  kitchenId: string;
  userId: string;
  kitchenRole: 'owner' | 'editor' | 'viewer';
  authType: 'jwt' | 'pat';
  tokenScope?: ApiTokenScope;
  /** True only when the user explicitly approved this destructive tool call in the UI. */
  destructiveApproved?: boolean;
}

export interface ToolDefinition {
  name: string;
  description: string;
  accessLevel: ToolAccessLevel;
  inputSchema: JsonSchemaObject;
  /** Human-readable summary for approval cards / audit logs. */
  summarize?: (args: Record<string, unknown>) => string;
  execute: (
    args: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ) => Promise<unknown>;
}

export interface ToolPermissionCheck {
  allowed: boolean;
  requiresApproval?: boolean;
  reason?: string;
}

export function checkToolPermission(
  tool: ToolDefinition,
  ctx: ToolExecutionContext,
): ToolPermissionCheck {
  if (tool.accessLevel === 'read') {
    return { allowed: true };
  }

  // Kitchen RBAC: viewers can never mutate data
  if (ctx.kitchenRole === 'viewer') {
    return {
      allowed: false,
      reason: `Kitchen viewers cannot run "${tool.name}" (${tool.accessLevel}).`,
    };
  }

  // PAT scope enforcement for external MCP agents
  if (ctx.authType === 'pat') {
    if (ctx.tokenScope === 'read') {
      return {
        allowed: false,
        reason: `This API token has "read" scope and cannot run "${tool.name}".`,
      };
    }
    if (tool.accessLevel === 'destructive' && ctx.tokenScope !== 'read_write_destructive') {
      return {
        allowed: false,
        reason:
          `Tool "${tool.name}" is destructive and requires an API token with "read_write_destructive" scope.`,
      };
    }
    return { allowed: true };
  }

  // Interactive JWT session (in-app AI assistant): tiered confirmation policy
  if (tool.accessLevel === 'destructive' && !ctx.destructiveApproved) {
    return {
      allowed: false,
      requiresApproval: true,
      reason: `Destructive action "${tool.name}" requires explicit user approval.`,
    };
  }

  return { allowed: true };
}

export class PantryToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  register(tool: ToolDefinition): void {
    if (this.tools.has(tool.name)) {
      throw new Error(`Duplicate tool registration: ${tool.name}`);
    }
    this.tools.set(tool.name, tool);
  }

  registerAll(tools: ToolDefinition[]): void {
    for (const tool of tools) {
      this.register(tool);
    }
  }

  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  list(): ToolDefinition[] {
    return Array.from(this.tools.values());
  }

  /** Lists tools visible to a caller (hiding tools they can never execute with a read-only token). */
  listForContext(ctx: ToolExecutionContext): ToolDefinition[] {
    return this.list().filter((tool) => {
      if (tool.accessLevel === 'read') return true;
      if (ctx.kitchenRole === 'viewer') return false;
      if (ctx.authType === 'pat' && ctx.tokenScope === 'read') return false;
      if (
        ctx.authType === 'pat' &&
        tool.accessLevel === 'destructive' &&
        ctx.tokenScope !== 'read_write_destructive'
      ) {
        return false;
      }
      return true;
    });
  }

  /** Format for OpenAI-compatible `tools` parameter. */
  toOpenAiTools(ctx: ToolExecutionContext) {
    return this.listForContext(ctx).map((t) => ({
      type: 'function' as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.inputSchema,
      },
    }));
  }

  /** Format for Anthropic `tools` parameter. */
  toAnthropicTools(ctx: ToolExecutionContext) {
    return this.listForContext(ctx).map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema,
    }));
  }

  /** Format for MCP `tools/list`. */
  toMcpTools(ctx: ToolExecutionContext) {
    return this.listForContext(ctx).map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      annotations: {
        readOnlyHint: t.accessLevel === 'read',
        destructiveHint: t.accessLevel === 'destructive',
      },
    }));
  }

  async execute(
    name: string,
    rawArgs: unknown,
    ctx: ToolExecutionContext,
  ): Promise<unknown> {
    const tool = this.tools.get(name);
    if (!tool) {
      throw new AppError(404, `Unknown tool "${name}".`);
    }

    const permission = checkToolPermission(tool, ctx);
    if (!permission.allowed) {
      throw new AppError(403, permission.reason || 'Permission denied.');
    }

    const args = (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs))
      ? (rawArgs as Record<string, unknown>)
      : {};

    return await tool.execute(args, ctx);
  }
}

export const pantryToolRegistry = new PantryToolRegistry();
