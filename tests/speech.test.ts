import { expect, it, vi } from "vitest";
import { speechSupport, spokenText, startDictation, type Recognition, type RecognitionClass } from "@/app/chat/speech";

function fakeEngine() {
  const engine = { start: vi.fn(), abort: vi.fn() } as unknown as Recognition;
  const Engine = function () { return engine; } as unknown as RecognitionClass;
  return { engine, Engine };
}
const heard = (...words: string[]) => ({ results: words.map((transcript) => ({ isFinal: true, 0: { transcript } })) });

it("reports no support so both buttons stay hidden", () => {
  expect(speechSupport({})).toEqual({ recognition: undefined, canSpeak: false });
});

it("finds the prefixed recognizer and speech output", () => {
  const { Engine } = fakeEngine();
  expect(speechSupport({ webkitSpeechRecognition: Engine, speechSynthesis: {}, SpeechSynthesisUtterance: Engine }))
    .toEqual({ recognition: Engine, canSpeak: true });
});

it("puts speech after the typed text and only reports it", () => {
  const { engine, Engine } = fakeEngine();
  const on = { text: vi.fn(), error: vi.fn(), end: vi.fn() };
  startDictation(Engine, "add ", on);
  engine.onresult!(heard("two", "samosas"));
  expect(engine.start).toHaveBeenCalledOnce();
  expect(on.text).toHaveBeenLastCalledWith("add two samosas");
});

it("ignores results that arrive after it is stopped", () => {
  const { engine, Engine } = fakeEngine();
  const on = { text: vi.fn(), error: vi.fn(), end: vi.fn() };
  startDictation(Engine, "", on)();
  engine.onresult!(heard("yes"));
  engine.onerror!({ error: "aborted" });
  engine.onend!();
  expect(engine.abort).toHaveBeenCalledOnce();
  expect([on.text, on.error, on.end].flatMap((call) => call.mock.calls)).toEqual([]);
});

it("explains a blocked microphone", () => {
  const { engine, Engine } = fakeEngine();
  const on = { text: vi.fn(), error: vi.fn(), end: vi.fn() };
  startDictation(Engine, "", on);
  engine.onerror!({ error: "not-allowed" });
  expect(on.error).toHaveBeenCalledWith(expect.stringContaining("blocked"));
});

it("reads prices naturally and skips dish and order IDs", () => {
  expect(spokenText("1. Samosa (D0002) at Kitchen · ₹90.00")).toBe("1. Samosa at Kitchen, 90 rupees");
  expect(spokenText("Order ID: 4bbeb810-a766-4001-bbf1-c6ea069bc4d6.")).toBe("The order ID is on screen.");
});
