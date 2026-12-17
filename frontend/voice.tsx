/// <reference types="dom-speech-recognition" />
import { useEffect, useRef, useState } from "react";
import { signedIn, dictationKey } from "./account";
import { Mic, Volume2, Square } from "lucide-react";

const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
const speaker = window.speechSynthesis;
type Props = {
  compact?: boolean;
  prompt?: string;
  onText?: (text: string) => void;
  disabled?: boolean;
};

export function Voice({ compact, prompt, onText, disabled }: Props) {
  const [active, setActive] = useState(false);
  const [error, setError] = useState("");
  const [listening, setListening] = useState(false);
  const callback = useRef(onText);
  callback.current = onText;
  const chat = !!prompt && !!onText;
  useEffect(() => {
    if (!active || disabled) return;
    let stopped = false;
    let mic: SpeechRecognition | undefined;
    let utterance: SpeechSynthesisUtterance | undefined;
    function fail(reason: string) {
      if (stopped) return;
      setActive(false);
      setListening(false);
      setError(reason);
    }
    function listen() {
      if (stopped) return;
      if (!callback.current) {
        setActive(false);
        return;
      }
      try {
        mic = new Recognition();
        mic.lang = (signedIn && localStorage.getItem(dictationKey)) || "en-US";
        mic.onresult = (e) => {
          if (stopped) return;
          const text = e.results[0][0].transcript.trim();
          if (!text) return fail("No speech detected. Try again or type.");
          stopped = true;
          setListening(false);
          if (!chat) setActive(false);
          callback.current?.(text);
        };
        mic.onerror = (e) =>
          fail(
            e.error === "not-allowed" || e.error === "service-not-allowed"
              ? "Microphone access blocked. Allow it in your browser or type instead."
              : "Speech recognition unavailable. Try again or type instead.",
          );
        mic.onend = () => {
          if (!stopped) {
            setActive(false);
            setListening(false);
          }
        };
        mic.start();
        setListening(true);
      } catch {
        fail("Microphone unavailable. You can still type.");
      }
    }
    if (prompt && speaker) {
      utterance = new SpeechSynthesisUtterance(prompt);
      utterance.lang = "en-US";
      utterance.onend = listen;
      utterance.onerror = () =>
        fail("Audio playback unavailable. Check your browser settings.");
      speaker.speak(utterance);
    } else listen();
    return () => {
      stopped = true;
      mic?.abort();
      if (utterance) speaker.cancel();
    };
  }, [active, disabled, prompt, chat]);
  useEffect(() => {
    if (disabled) {
      setActive(false);
      setListening(false);
    }
  }, [disabled]);
  if (onText ? !Recognition : !speaker) return null;
  const title = chat ? "Voice chat" : onText ? "Dictate" : "Listen to day";
  return (
    <div className={compact ? "voice compactVoice" : "voice"}>
      <button
        type="button"
        aria-label={!active ? title : undefined}
        title={
          active
            ? "Stop"
            : onText
              ? "Use microphone · Speech may be processed by your browser’s provider."
              : title
        }
        disabled={disabled}
        aria-pressed={active}
        onClick={() => {
          setError("");
          setListening(false);
          setActive(!active);
        }}
      >
        {active ? <Square /> : onText ? <Mic /> : <Volume2 />}
        {active
          ? listening
            ? "Listening… Stop"
            : "Stop playback"
          : compact
            ? null
            : title}
      </button>
      {onText && (!compact || active) && (
        <small>Speech may be processed by your browser’s provider.</small>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
