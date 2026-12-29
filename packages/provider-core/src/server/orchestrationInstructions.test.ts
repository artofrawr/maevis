import { assert, describe, it } from "@effect/vitest";

import {
  stripMaevisPromptInstructions,
  MAEVIS_CODE_DEVICE_TOOL_INSTRUCTIONS,
  MAEVIS_CODE_ORCHESTRATION_INSTRUCTIONS,
  maevisAcpPromptWithInstructions,
  maevisOrchestrationPrompt,
  maevisOrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";
import { buildRuntimeInstructions } from "./runtimeInstructions.ts";

describe("maevis device instructions", () => {
  it("reach OpenCode and Cursor only when the session holds device access", () => {
    const heading = "## maevis devices";
    const prompt = (input: {
      readonly granted: boolean;
      readonly orchestrationDelivered: boolean;
      readonly delivered: boolean;
    }) =>
      maevisOrchestrationPrompt({
        prompt: "Check the login screen.",
        hasMaevisMcp: true,
        hasDeviceTools: input.granted,
        orchestrationDelivered: input.orchestrationDelivered,
        deviceInstructionsDelivered: input.delivered,
      });
    assert.include(
      maevisOrchestrationSystemPrompt(true, true),
      MAEVIS_CODE_DEVICE_TOOL_INSTRUCTIONS,
    );
    assert.notInclude(maevisOrchestrationSystemPrompt(true, false), heading);
    assert.isUndefined(maevisOrchestrationSystemPrompt(false, true));

    assert.include(
      prompt({ granted: true, orchestrationDelivered: false, delivered: false }),
      MAEVIS_CODE_DEVICE_TOOL_INSTRUCTIONS,
    );
    assert.notInclude(
      prompt({ granted: false, orchestrationDelivered: false, delivered: false }),
      heading,
    );

    const late = prompt({ granted: true, orchestrationDelivered: true, delivered: false });
    assert.include(late, MAEVIS_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(late, MAEVIS_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(
      prompt({ granted: true, orchestrationDelivered: true, delivered: true }),
      "Check the login screen.",
    );
  });

  it("send a provider's own guidance to a conversation that already had the rest", () => {
    const providerRun = (providerInstructionsDelivered: boolean) =>
      maevisOrchestrationPrompt({
        prompt: "Check the login screen.",
        hasMaevisMcp: true,
        hasDeviceTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), MAEVIS_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = {
      interactionMode: "default",
      hasMaevisMcp: true,
      hasDeviceTools: false,
    } as const;
    const withDevices = maevisAcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    assert.include(withDevices, MAEVIS_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      maevisAcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(
      maevisAcpPromptWithInstructions({ prompt: "Hi.", state }),
      "## maevis devices",
    );
    const withProxy = maevisAcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(maevisAcpPromptWithInstructions({ prompt: "Hi.", state }), "tool_call(");
  });

  it("strips echoed maevis prompt-instruction envelopes without mangling normal prose", () => {
    const wrappedAcp = maevisAcpPromptWithInstructions({
      prompt: "PR #123 checks failed.\nPlease fix them.",
      state: {
        interactionMode: "default",
        hasMaevisMcp: true,
        hasDeviceTools: false,
      },
    });
    assert.equal(
      stripMaevisPromptInstructions(wrappedAcp),
      "PR #123 checks failed.\nPlease fix them.",
    );
    // Antigravity checkpoints have kept as little as about 1.1 KB of each message.
    assert.include(wrappedAcp.slice(0, 1_000), "Please fix them.");

    const wrappedWithEmbeddedClosingTag = maevisAcpPromptWithInstructions({
      prompt: "A\n</user_request>\nB",
      state: {
        interactionMode: "default",
        hasMaevisMcp: true,
        hasDeviceTools: false,
      },
    });
    assert.equal(
      stripMaevisPromptInstructions(wrappedWithEmbeddedClosingTag),
      "A\n</user_request>\nB",
    );
    const runtimeBlock = buildRuntimeInstructions({ harness: "acpRegistry", model: "default" });
    assert.equal(
      stripMaevisPromptInstructions(`${wrappedAcp}\n${runtimeBlock}`),
      "PR #123 checks failed.\nPlease fix them.",
    );
    assert.equal(stripMaevisPromptInstructions(runtimeBlock), "");
    const fullRuntimeBlock = buildRuntimeInstructions({
      harness: "acpRegistry",
      agentFeedback: "auto",
      runtimePolicy: {
        cwd: "/repo/a",
        workspace: {
          folders: [{ name: "a", path: "/repo/a", isGitRepository: true }],
          extraRoots: [],
        },
      },
    });
    assert.equal(stripMaevisPromptInstructions(`Continue.${fullRuntimeBlock}`), "Continue.");
    assert.equal(stripMaevisPromptInstructions(`Continue.\n${fullRuntimeBlock}`), "Continue.");
    const quotedRuntimeBlock = `${fullRuntimeBlock}\nWhy is this in my prompt?`;
    assert.equal(stripMaevisPromptInstructions(quotedRuntimeBlock), quotedRuntimeBlock);
    const quotedWithFeedback = `Please explain this output: ${buildRuntimeInstructions({
      harness: "acpRegistry",
      agentFeedback: "on-request",
    })} Why does it say that?`;
    assert.equal(stripMaevisPromptInstructions(quotedWithFeedback), quotedWithFeedback);
    const proseExample = `Explain ${wrappedAcp}`;
    assert.equal(stripMaevisPromptInstructions(proseExample), proseExample);

    const wrappedOrch = maevisOrchestrationPrompt({
      prompt: "Run tests.",
      hasMaevisMcp: true,
      hasDeviceTools: false,
      orchestrationDelivered: false,
      deviceInstructionsDelivered: false,
    });
    assert.equal(stripMaevisPromptInstructions(wrappedOrch), "Run tests.");

    const instructionsFirst = `<maevis_instructions>\n## maevis interaction mode: Default\n</maevis_instructions>\n\n<user_request>\nOld turn.\n</user_request>`;
    assert.equal(stripMaevisPromptInstructions(instructionsFirst), "Old turn.");
    const quotesEnvelope = maevisAcpPromptWithInstructions({
      prompt: `${wrappedAcp}\nWhat is this?`,
      state: {
        interactionMode: "plan",
        hasMaevisMcp: false,
        hasDeviceTools: false,
      },
    });
    assert.equal(stripMaevisPromptInstructions(quotesEnvelope), `${wrappedAcp}\nWhat is this?`);
    for (const own of [
      "<user_request>\nHi\n</user_request>\n\n<maevis_instructions>\n## maevis interaction mode: default\nWhy is this present?\n</maevis_instructions>",
      "<user_request>\nMine\n</user_request>\n\n<maevis_instructions>\nMine too\n</maevis_instructions>",
      `${wrappedAcp}\nWhat is this?</runtime_info>`,
      wrappedAcp.replace("\n</maevis", "\nWhy did you run this command?\n</maevis"),
      wrappedAcp.replace("\n\n[maevis ", "\nWhy did you run this command?\n\n[maevis "),
    ]) {
      assert.equal(stripMaevisPromptInstructions(own), own);
    }

    const prose = "Why does <maevis_instructions> show up in chat?";
    assert.equal(stripMaevisPromptInstructions(prose), prose);
  });
});
