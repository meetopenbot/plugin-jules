import { uiWidget } from "@meetopenbot/plugin-sdk";

export const buildApiKeyWidget = (agentId: string, threadId: string | undefined, reason?: string) =>
  uiWidget({
    agentId,
    threadId,
    widget: {
      kind: "form",
      widgetId: `jules_api_key_request_${Date.now()}`,
      title: "Jules API Key Required",
      description: `Jules could not authenticate${reason ? ` (${reason})` : ""}. Provide a Jules API key to continue.`,
      fields: [
        {
          id: "apiKey",
          label: "API Key",
          type: "text",
          placeholder: "Jules API key",
          required: true,
        },
      ],
      submitLabel: "Save API Key",
      metadata: {
        type: "api_key_request",
        source: "jules",
      },
    },
  });
