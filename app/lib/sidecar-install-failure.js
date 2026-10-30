/** Classify recorded installer output without treating account access as a retryable download. */
export function describeSidecarInstallFailure(error) {
  const text = String(error || "");
  const huggingFaceDenied = /huggingface\.co/i.test(text) && /\b(?:401|403)\b/.test(text);
  if (/GatedRepoError|Cannot access gated repo|Model access required/i.test(text) || huggingFaceDenied) {
    const model = text.match(/huggingface\.co\/([\w.-]+\/[\w.-]+)/i)?.[1];
    return {
      kind: "model-access", retryable: false,
      actionUrl: model ? `https://huggingface.co/${model}` : "https://huggingface.co/settings/tokens",
      message: "Model access required: accept the model's conditions on Hugging Face, then open Plugins → Model download access and connect a read token from that account before retrying. Auto Fail-Safe cannot grant account access.",
    };
  }
  if (/Python\.h|Failed building wheel for fairseq|fairseq.*engine verification failed/i.test(text)) {
    return { kind: "rvc-runtime", retryable: true,
      message: "RVC requires its separate Python 3.10 environment. Repair will install it inside Studio without changing the shared AI runtime." };
  }
  return { kind: "install", retryable: true, message: text || "Sidecar installation failed" };
}
