const USER_FACING_STEP_TOOLS = new Set([
  "send_choice",
  "multi_message",
  "send_sticker",
  "send_html_card",
  "quote_sticker",
]);

interface TurnStepLike {
  text?: string;
  toolCalls?: ReadonlyArray<{ toolName?: string }>;
}

function shouldKeepEarlierStepText(step: TurnStepLike): boolean {
  const calls = step.toolCalls;
  if (!calls || calls.length === 0) return true;
  return calls.some(
    (call) => call.toolName !== undefined && USER_FACING_STEP_TOOLS.has(call.toolName),
  );
}

/**
 * AI SDK result.text contains only the last step. Preserve earlier step text when
 * the final step is empty or when the earlier step emitted visible narration around
 * a user-facing interactive tool (e.g. send_choice / multi_message), while dropping
 * internal tool-planning narration emitted on intermediate search/read tool steps.
 */
export function getTurnResponseTexts(
  finalText: string,
  steps: ReadonlyArray<TurnStepLike> | undefined,
): string[] {
  const trimmedFinal = finalText.trim();
  const earlierSteps = steps?.slice(0, -1) ?? [];
  if (!trimmedFinal) {
    return earlierSteps.map((step) => (step.text ?? "").trim()).filter(Boolean);
  }
  return [
    ...earlierSteps
      .filter((step) => shouldKeepEarlierStepText(step))
      .map((step) => (step.text ?? "").trim()),
    trimmedFinal,
  ].filter(Boolean);
}
