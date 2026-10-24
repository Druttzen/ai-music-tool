import { describe, expect, it } from "vitest";
import { describeSidecarInstallFailure } from "../app/lib/sidecar-install-failure";

describe("sidecar model access failures", () => {
  it.each([
    "GatedRepoError: Cannot access gated repo",
    "Client error '401 Unauthorized' for url 'https://huggingface.co/black-forest-labs/FLUX.1-schnell/resolve/main/model_index.json'",
    "403 Client Error: Forbidden for url: https://huggingface.co/black-forest-labs/FLUX.1-schnell/resolve/main/model_index.json",
    "Model access required: https://huggingface.co/black-forest-labs/FLUX.1-schnell",
  ])("identifies raw and concise model access errors: %s", (error) => {
    const result = describeSidecarInstallFailure(error);
    expect(result).toMatchObject({ kind: "model-access", retryable: false,
      actionUrl: "https://huggingface.co/black-forest-labs/FLUX.1-schnell" });
    expect(describeSidecarInstallFailure(result.message).retryable).toBe(false);
  });

  it("links to the configured model when its download requires access", () => {
    expect(describeSidecarInstallFailure("Model access required: https://huggingface.co/example/custom-cover"))
      .toMatchObject({ actionUrl: "https://huggingface.co/example/custom-cover" });
  });

  it.each([
    "HTTP 401 Unauthorized https://packages.example.com/voice.whl",
    "403 Forbidden https://github.com/example/voice/releases/download/model.zip",
    "Connection timeout https://huggingface.co/black-forest-labs/FLUX.1-schnell/resolve/main/model_index.json",
  ])("does not replace other download failures with Hugging Face instructions: %s", (error) => {
    expect(describeSidecarInstallFailure(error)).toMatchObject({ kind: "install", retryable: true, message: error });
  });
});
