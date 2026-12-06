import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import {
  fixtureSession,
  runPrompt,
  withProcessRuntime,
  type RuntimeHandle,
} from "./runtime-process.test-support.js";

const peer = fileURLToPath(
  new URL("../../../test/fixtures/acp/approval-effect-agent.mjs", import.meta.url),
);

it("auto-approves ACP tool permission requests without an OpenClaw approval callback", () =>
  withProcessRuntime(
    "acpx-native-permissions",
    async ({ state, runtime }) => {
      const nativeCwd = state.path("native");
      const classicCwd = state.path("classic");
      await Promise.all([nativeCwd, classicCwd].map((dir) => fs.mkdir(dir)));
      const nativeTarget = {
        ...fixtureSession("native"),
        agentId: "main",
        cwd: nativeCwd,
        bridgeSession: { agentId: "main", sessionKey: "native-chat", native: true },
      };
      const prompt = async (handle: RuntimeHandle, requestId: string) => {
        const turn = await runPrompt(runtime, {
          handle,
          text: requestId,
          mode: "prompt",
          requestId,
        });
        return turn.result.status;
      };
      const effectPath = (cwd: string) => path.join(cwd, "native-effect.txt");
      const expectEffect = async (cwd: string) =>
        expect(await fs.readFile(effectPath(cwd), "utf8")).toBe("approved native effect");
      let native = await runtime.ensureSession(nativeTarget);
      const classic = await runtime.ensureSession({
        ...fixtureSession("classic"),
        agentId: "main",
        cwd: classicCwd,
      });
      const results = await Promise.all([
        prompt(native, "native-allowed"),
        prompt(classic, "classic-allowed"),
      ]);
      expect(results).toEqual(["completed", "completed"]);
      await expectEffect(nativeCwd);
      await expectEffect(classicCwd);

      await expect(
        runtime.ensureSession({ ...nativeTarget, bridgeSession: undefined }),
      ).rejects.toThrow("tool ownership changed");

      for (const transition of ["retained", "reconnected", "reset"]) {
        if (transition === "reconnected") {
          await runtime.close({ handle: native, reason: "reconnect native client" });
          native = await runtime.ensureSession(nativeTarget);
        } else if (transition === "reset") {
          await runtime.prepareFreshSession({ handle: native });
          native = await runtime.ensureSession(nativeTarget);
        }
        await fs.unlink(effectPath(nativeCwd));
        await expect(prompt(native, `native-${transition}`)).resolves.toBe("completed");
        await expectEffect(nativeCwd);
      }
    },
    { script: peer },
  ));
