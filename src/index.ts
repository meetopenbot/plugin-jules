import {
  agentOutput,
  definePlugin,
  shouldHandleInvoke,
  uiWidget,
  type AgentInvokeEvent,
  type PluginHandlerContext,
  type UIWidgetResponseEvent,
} from "@meetopenbot/plugin-sdk";
import { connect } from "@google/jules-sdk";
import type { SessionConfig } from "@google/jules-sdk";
import { SessionOutcome } from "@google/jules-sdk/types";
import { buildApiKeyWidget } from "./ui";

const JULES_API_KEY_ENV_VAR = "JULES_API_KEY";

function summarizeOutcome(outcome: SessionOutcome): string {
  const lines: string[] = [];
  lines.push(`**Session:** ${outcome.title || outcome.sessionId}`);
  lines.push(`**State:** ${outcome.state}`);

  if (outcome.pullRequest) {
    lines.push(`**Pull request:** [${outcome.pullRequest.title}](${outcome.pullRequest.url})`);
  }

  for (const output of outcome.outputs) {
    if (output.type === "pullRequest") {
      const pr = output.pullRequest;
      lines.push(`**Output (PR):** [${pr.title}](${pr.url})`);
    }
  }

  const files = outcome.generatedFiles().all();
  if (files.length > 0) {
    lines.push("\n**Generated files:**");
    for (const f of files.slice(0, 20)) {
      lines.push(`- \`${f.path}\``);
    }
    if (files.length > 20) {
      lines.push(`- _…and ${files.length - 20} more_`);
    }
  }

  const changeSet = outcome.changeSet();
  if (changeSet) {
    const parsed = changeSet.parsed();
    const adds = parsed.files.reduce((n, f) => n + f.additions, 0);
    const dels = parsed.files.reduce((n, f) => n + f.deletions, 0);
    lines.push(`\n**Change set:** ${parsed.summary.totalFiles} file(s) changed (${adds}+ / ${dels}-)`);
  }

  return lines.join("\n");
}

const plugin = definePlugin({
  name: "Jules",
  description: "Jules cloud coding agent (GitHub or repo-less runs)",
  configSchema: {
    type: "object",
    properties: {
      apiKey: { type: "string", format: "password" },
      githubRepo: {
        type: "string",
        description: "Optional GitHub repo as owner/name (e.g. acme/app). Omit for repo-less sessions.",
      },
      baseBranch: {
        type: "string",
        description: "Branch to start from when githubRepo is set (default: main)",
      },
      autoPr: {
        type: "boolean",
        description: "When true, Jules may open a PR on completion (default: true)",
      },
    },
  },
  factory: (context) => (builder) => {
    const getApiKey = () => (context.config.apiKey as string) || process.env[JULES_API_KEY_ENV_VAR];

    builder.on("agent:invoke", async function* (event: AgentInvokeEvent, ctx: PluginHandlerContext) {
      if (!shouldHandleInvoke(event, context.agentId)) return;

      const { content } = event.data;
      const threadId = event.meta?.threadId ?? ctx.state.threadId;
      const apiKey = getApiKey();

      if (!apiKey) {
        yield buildApiKeyWidget(context.agentId, threadId);
        return;
      }

      const githubRepo = (context.config.githubRepo as string | undefined)?.trim();
      const baseBranch = ((context.config.baseBranch as string | undefined) || "main").trim();
      const autoPr = context.config.autoPr !== false;

      const sessionConfig: SessionConfig = {
        prompt: content?.trim(),
        title: "OpenBot Jules run",
        requireApproval: false,
        autoPr,
      };

      if (githubRepo) {
        sessionConfig.source = { github: githubRepo, baseBranch };
      }

      try {
        yield agentOutput({
          agentId: context.agentId,
          content: "Starting Jules run in the cloud (this may take a while)…",
          threadId,
        });

        const client = connect({ apiKey });
        const run = await client.run(sessionConfig);

        yield agentOutput({
          agentId: context.agentId,
          content: `Jules session **${run.id}** is running.`,
          threadId,
        });

        const stream = run.stream();

        for await (const activity of stream) {
          switch (activity.type) {
            case 'planGenerated':
              yield agentOutput({
                agentId: context.agentId,
                content: `Plan: ${activity.plan.steps.map((s) => s.title).join(", ")}`,
                threadId,
              });
              break;
            case 'agentMessaged':
              yield agentOutput({
                agentId: context.agentId,
                content: `Agent says: ${activity.message}`,
                threadId,
              });
              break;
            case 'sessionCompleted':
              yield agentOutput({
                agentId: context.agentId,
                content: `Session complete!`,
                threadId,
              });
              break;
            case 'sessionFailed':
              yield agentOutput({
                agentId: context.agentId,
                content: `Session failed: ${activity.reason}`,
                threadId,
              });
              break;
            default:
              yield agentOutput({
                agentId: context.agentId,
                content: `Unknown activity: ${activity.type}`,
                threadId,
              });
              break;
          }
        }
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        yield agentOutput({
          agentId: context.agentId,
          content: `**Jules error:** ${message}`,
          threadId,
        });
      }
    });

    builder.on("client:ui:widget:response", async function* (event: UIWidgetResponseEvent) {
      const { metadata, values, widgetId } = event.data;
      if (metadata?.type !== "api_key_request" || metadata?.source !== "jules" || !values?.apiKey) return;

      await context.storage.createVariable({
        key: JULES_API_KEY_ENV_VAR,
        value: values.apiKey as string,
        secret: true,
      });

      yield uiWidget({
        agentId: context.agentId,
        widget: {
          widgetId,
          kind: "message",
          title: "API Key Saved",
          body: "API key saved. Please retry your request.",
          state: "submitted",
          actions: [{ id: "ok", label: "Got it", variant: "primary" }],
        },
      });
    });
  },
});

export default plugin;
