// Browser speech tools only: no model call, no API key. Nothing here can send a message.
type RecognitionResult = { isFinal: boolean; 0: { transcript: string } };
export type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
};
export type RecognitionClass = new () => Recognition;

export function speechSupport(scope: object) {
  const browser = scope as {
    SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass;
    speechSynthesis?: unknown; SpeechSynthesisUtterance?: unknown;
  };
  return {
    recognition: browser.SpeechRecognition ?? browser.webkitSpeechRecognition,
    canSpeak: Boolean(browser.speechSynthesis && browser.SpeechSynthesisUtterance),
  };
}

const dictationErrors: Record<string, string> = {
  "not-allowed": "Microphone access is blocked. Allow it in your browser, or type your message.",
  "no-speech": "I didn’t hear anything. Try the mic again.",
  "audio-capture": "No microphone was found.",
  network: "Your browser’s speech service is unreachable. Type your message instead.",
};

// Writes what was heard after anything already typed. The user reviews it and presses Send.
export function startDictation(Engine: RecognitionClass, typed: string, on: {
  text: (value: string) => void; error: (message: string) => void; end: () => void;
}) {
  const engine = new Engine();
  engine.lang = "en-IN";
  engine.interimResults = true;
  engine.continuous = false;
  let stopped = false;
  engine.onresult = (event) => {
    if (stopped) return;
    const heard = Array.from(event.results, (result) => result[0].transcript).join(" ").replace(/\s+/g, " ").trim();
    on.text([typed.trim(), heard].filter(Boolean).join(" ").slice(0, 1200));
  };
  engine.onerror = (event) => {
    if (!stopped && event.error !== "aborted") on.error(dictationErrors[event.error] ?? "Voice input failed. Type your message instead.");
  };
  engine.onend = () => { if (!stopped) on.end(); };
  engine.start();
  // After stop, late results are ignored so they cannot refill a sent message box.
  return () => { stopped = true; engine.abort(); };
}

export function spokenText(reply: string) {
  return reply
    .replace(/\s*\(D\d{4}\)/g, "")
    .replace(/Order ID: [\da-f-]{36}\.?/gi, "The order ID is on screen.")
    .replace(/₹([\d,]+)(?:\.00)?/g, "$1 rupees")
    .replace(/ · /g, ", ");
}
