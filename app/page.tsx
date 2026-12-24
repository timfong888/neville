"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { displayTitle, hashOf, neutralScript, scriptLines, toYouStatement, VARIANT_COUNT } from "@/lib/script";
import { FALLBACK_TITLE, noteForReason } from "@/lib/create";
import { newAttemptId, codeRef, copyLine } from "@/lib/attemptId";
import { FREE_ANON_GENERATIONS } from "@/lib/architecture";
import Link from "next/link";
import { useRouter as useNextRouter } from "next/navigation";
import { DEFAULT_VOICE_ID, resolveVoice, voiceBlurb } from "@/lib/voices";
import { paceSupport } from "@/lib/voiceMix";
import { ensureModeVoice, readMode } from "@/lib/modeStore";
import { readVoiceChoice, writeVoiceChoice } from "@/lib/voiceStore";
import { advanceMix, peekMixVoice, readMixOn } from "@/lib/voiceMixStore";
import { readCadenceStepChoice, readPaceChoice, readSpeedStepChoice, readToneChoice, writeSpeedStepChoice, writeCadenceStepChoice } from "@/lib/deliveryStore";
import { SPEED_OPTIONS, CADENCE_OPTIONS, type SpeedStep, type CadenceStep } from "@/lib/voice/options";
import { readStarts, readEnds, type ServerVoice, type VoicesResponse } from "@/lib/api/client";
import { REPEAT_MINUTES } from "@/lib/repetition";
import { composeSession, savedRecording, scriptOnly, scriptTiming, trimmedShares } from "@/lib/repetitionClient";
import { readBellOn, readRepeatMinutes, writeBellOn, writeRepeatMinutes } from "@/lib/repetitionStore";
import { startingDraft, writeDraft } from "@/lib/draftStore";
import { lineStarts } from "@/lib/audio";
import { CLOSING } from "@/lib/prompt";
import { DEFAULT_MUSIC, type Segment } from "@/lib/music";
import { MusicBed, prefetchMusic, speechOf } from "@/lib/musicBed";
import { readMusicChoice, readMusicVolume, writeMusicVolume } from "@/lib/musicStore";
import { LIBRARY_WEB_ROUTE, playlistLabel } from "@/lib/create";
import { newId } from "@/lib/library/model";
import { resolveStore } from "@/lib/library/useLibrary";
import Onboarding from "@/app/components/Onboarding";
import { WaitingPhrasesWeb } from "@/app/components/WaitingPhrasesWeb";
import { NevilleQuotesFade } from "@/app/components/NevilleQuotesFade";
import { charOverage, editEnablesRerecord, linesFromText, rrButtonLabel, rrErrorMessage } from "@/lib/scriptEdit";

type Stage = "form" | "making" | "player";

const EXAMPLES = [
  "I am calm and confident when I speak",
  "I am healthy and strong",
  "I run my own business doing work I love",
  "I have a loving, easy relationship with my family",
];

type Made = {
  lines: string[];
  url: string;
  voiceId: string;
  voiceName: string;
  voiceRoute?: "adult";
  source: string;
  /** 2–5 word title from the model, via X-Title. Absent for templates and fallbacks. */
  title?: string;
  starts?: number[];
  ends?: number[];
  /** Programming mode (#77): the script alone, without the loop, for Save. */
  saveUrl?: string;
  saveLines?: string[];
  /** Script-only timing for Save when session timing covers the full loop. */
  saveStarts?: number[];
  saveEnds?: number[];
  /** Programming mode: where the voice speaks, so the long session is not decoded again. */
  speech?: Segment[];
};


function readCount(): number {
  try {
    return Number(window.localStorage.getItem("nv_free") ?? "0") || 0;
  } catch {
    return 0;
  }
}
function writeCount(n: number) {
  try {
    window.localStorage.setItem("nv_free", String(n));
  } catch {
    /* private mode: the counter just resets */
  }
}

export default function DemoPage() {
  const nextRouter = useNextRouter();
  const [stage, setStage] = useState<Stage>("form");
  const [want, setWant] = useState("");
  const [scriptMode, setScriptModeState] = useState<"enhance" | "exact">("enhance");
  const setScriptMode = (mode: "enhance" | "exact") => {
    setScriptModeState(mode);
    try { window.localStorage.setItem("nv_script_mode", mode); } catch { /* private mode */ }
  };
  const [speedStep, setSpeedStepState] = useState<SpeedStep>(() => readSpeedStepChoice());
  const setSpeedStep = (id: SpeedStep) => { setSpeedStepState(id); writeSpeedStepChoice(id); };
  const [cadenceStep, setCadenceStepState] = useState<CadenceStep>(() => readCadenceStepChoice());
  const setCadenceStep = (id: CadenceStep) => { setCadenceStepState(id); writeCadenceStepChoice(id); };
  // Programming mode (#77): minutes of repetition after the script, and the bell between them.
  const [repeatMin, setRepeatMin] = useState(0);
  const [bellOn, setBellOn] = useState(true);
  useEffect(() => {
    setRepeatMin(readRepeatMinutes());
    setBellOn(readBellOn());
  }, []);
  const [name, setName] = useState("");
  // Typing saves the draft, so a trip to Settings or a reload keeps it (#100).
  // Only edits save: a shared link fills the form without replacing the draft.
  const editWant = (v: string) => {
    setWant(v);
    writeDraft({ want: v, name });
  };
  const editName = (v: string) => {
    setName(v);
    writeDraft({ want, name: v });
  };
  const [variant, setVariant] = useState(0);
  // A recording made by the server for this wish. Null means the free
  // fallback: a template script read by the device's own voice.
  const [made, setMade] = useState<Made | null>(null);
  // The server's own script when only the voice failed: read by the device voice.
  const [fallback, setFallback] = useState<string[] | null>(null);
  const [note, setNote] = useState("");
  const attemptId = useRef("");
  const attemptBuild = useRef("");
  const audio = useRef<HTMLAudioElement | null>(null);
  const [used, setUsed] = useState(0);
  const [gate, setGate] = useState(false);
  const [shared, setShared] = useState(false);
  // The library id once this result is saved; cleared when a new one is made.
  const [savedId, setSavedId] = useState("");
  const [saving, setSaving] = useState(false);

  // Script editing + re-record state.
  const [editScript, setEditScript] = useState("");
  const [rrRunning, setRrRunning] = useState(false);
  // A ref, not state: a second tap can land before the screen re-renders (#615).
  const rrLock = useRef(false);
  const [rrError, setRrError] = useState("");
  const [prevMade, setPrevMade] = useState<Made | null>(null);
  // Voice and pace for re-record. Initialized from the recording; changing here updates the label.
  const [rrVoiceId, setRrVoiceId] = useState("");
  const [rrVoiceName, setRrVoiceName] = useState("");
  const [initRrVoiceId, setInitRrVoiceId] = useState("");

  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceURI, setVoiceURI] = useState("");
  // The voice chosen in Settings. Read after load; the demo itself still speaks
  // with the device's voice.
  const [studioVoice, setStudioVoice] = useState(() => resolveVoice(DEFAULT_VOICE_ID));
  // The voice the next recording will use: the chosen one, or with Mix voices on the next in the mix.
  const [nextVoice, setNextVoice] = useState(() => resolveVoice(DEFAULT_VOICE_ID));
  const [mixOn, setMixOn] = useState(false);
  // The voice of the recording being made now, for the "making" steps.
  const [makingVoice, setMakingVoice] = useState(() => resolveVoice(DEFAULT_VOICE_ID));
  const refreshNextVoice = useCallback(() => {
    ensureModeVoice();
    const chosen = resolveVoice(readVoiceChoice());
    const on = readMixOn();
    setStudioVoice(chosen);
    setMixOn(on);
    setNextVoice(on ? resolveVoice(peekMixVoice()) : chosen);
  }, []);
  useEffect(() => {
    refreshNextVoice();
  }, [refreshNextVoice]);
  const [serverVoices, setServerVoices] = useState<ServerVoice[]>([]);
  useEffect(() => {
    fetch("/api/voices")
      .then((r) => r.json() as Promise<VoicesResponse>)
      .then((d) => setServerVoices(d.voices.filter((v) => v.generate)))
      .catch(() => {});
  }, []);
  const [canSpeak, setCanSpeak] = useState(true);
  const [music, setMusic] = useState(true);
  const [volume, setVolume] = useState(0.6);
  const [playing, setPlaying] = useState(false);
  const [idx, setIdx] = useState(-1);
  const [toast, setToast] = useState("");
  const [playingVoice, setPlayingVoice] = useState<string | null>(null);
  const sampleAudio = useRef<HTMLAudioElement | null>(null);

  const toggleSample = (id: string, sample: string) => {
    if (playingVoice === id) {
      sampleAudio.current?.pause();
      sampleAudio.current = null;
      setPlayingVoice(null);
      return;
    }
    sampleAudio.current?.pause();
    const a = new Audio(sample);
    sampleAudio.current = a;
    setPlayingVoice(id);
    a.onended = () => { setPlayingVoice(null); sampleAudio.current = null; };
    a.onerror = () => { setPlayingVoice(null); sampleAudio.current = null; };
    void a.play();
  };

  const token = useRef(0);
  const bed = useRef<MusicBed | null>(null);
  const scriptContainerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<(HTMLDivElement | null)[]>([]);
  // Where the voice speaks in the current recording, so the music can dip under it.
  const speech = useRef<Segment[]>([]);
  useEffect(() => {
    setVolume(readMusicVolume());
    const choice = readMusicChoice();
    setMusic(choice !== "none");
    prefetchMusic(choice);
  }, []);

  // Without a server recording the device reads the script the server wrote,
  // when it sent one, else a general script. It never reads the typed wish back:
  // only the server's text model vets a wish.
  const lines = useMemo(() => made?.lines ?? fallback ?? neutralScript(name.trim()), [made, fallback, name]);
  const hue = useMemo(() => hashOf(want + variant) % 360, [want, variant]);
  // Voices, free counter, and shared links.
  useEffect(() => {
    setUsed(readCount());
    try {
      const m = window.localStorage.getItem("nv_script_mode");
      if (m === "exact" || m === "enhance") setScriptModeState(m);
    } catch { /* private mode */ }
    // A shared link only fills in the form; nothing plays until Create.
    // Otherwise restore what the listener typed before visiting Settings (#100).
    const d = startingDraft(window.location.search);
    setWant(d.want);
    setName(d.name);
    if (d.shared) setShared(true);
    if (!("speechSynthesis" in window)) {
      setCanSpeak(false);
      return;
    }
    const load = () => {
      const all = window.speechSynthesis.getVoices();
      const lang = (navigator.language || "en").slice(0, 2);
      const mine = all.filter((v) => v.lang.toLowerCase().startsWith(lang));
      const list = (mine.length ? mine : all).slice(0, 40);
      setVoices(list);
      setVoiceURI((cur) => cur || list.find((v) => v.default)?.voiceURI || list[0]?.voiceURI || "");
    };
    load();
    window.speechSynthesis.addEventListener?.("voiceschanged", load);
    return () => {
      window.speechSynthesis.removeEventListener?.("voiceschanged", load);
      window.speechSynthesis.cancel();
      bed.current?.stop();
    };
  }, []);

  // Leaving the page always ends playback, with or without a speech engine:
  // the token bump silences pending read-along timers, and the pad stops.
  useEffect(
    () => () => {
      token.current++;
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      audio.current?.pause();
      audio.current = null;
      bed.current?.stop();
      bed.current = null;
    },
    [],
  );
  // A recording lives only in this tab. Free its memory when it is replaced.
  useEffect(
    () => () => {
      if (made) URL.revokeObjectURL(made.url);
      if (made?.saveUrl) URL.revokeObjectURL(made.saveUrl);
    },
    [made],
  );
  useEffect(() => {
    speech.current = [];
    if (!made) return;
    if (made.speech) {
      speech.current = made.speech;
      return;
    }
    let live = true;
    void fetch(made.url)
      .then((r) => r.blob())
      .then(speechOf)
      .then((s) => live && (speech.current = s))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [made]);

  // Auto-scroll the script player to keep the active line centred in view.
  useEffect(() => {
    if (idx < 0 || !scriptContainerRef.current) return;
    const el = lineRefs.current[idx];
    if (!el) return;
    const container = scriptContainerRef.current;
    const offset = el.offsetTop - container.offsetHeight / 2 + el.offsetHeight / 2;
    container.scrollTo({ top: Math.max(0, offset), behavior: "smooth" });
  }, [idx]);

  const stop = useCallback(() => {
    token.current++;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    audio.current?.pause();
    audio.current = null;
    bed.current?.stop();
    bed.current = null;
    setPlaying(false);
  }, []);

  // Must run inside the tap handler: mobile browsers only allow speech and
  // audio that start from a user gesture. All lines are queued at once.
  const play = useCallback(() => {
    stop();
    const mine = ++token.current;
    setPlaying(true);
    setIdx(0);
    if (music) {
      // Music on with "No music" chosen in Settings plays the default track.
      const choice = readMusicChoice();
      bed.current = new MusicBed();
      const md = readMode();
      void bed.current.start(choice === "none" ? DEFAULT_MUSIC : choice, volume, md.fadeInS, md.duck);
    }

    // A server recording: play the file and move the read-along by its clock.
    if (made) {
      const a = new Audio(made.url);
      audio.current = a;
      // With pauses, the server knows where each line starts; otherwise estimate by length.
      const starts = made.starts ?? lineStarts(lines);
      a.ontimeupdate = () => {
        if (token.current !== mine || !a.duration) return;
        const at = a.currentTime / a.duration;
        let i = 0;
        while (i + 1 < starts.length && starts[i + 1] <= at) i++;
        setIdx(i);
      };
      // Dip the music under each spoken stretch, on the audio clock.
      a.onplaying = () => {
        if (token.current !== mine) return;
        // iOS can leave the music's AudioContext suspended or interrupted once the voice starts (#52).
        bed.current?.resume();
        if (speech.current.length) bed.current?.duckFor(speech.current, a.currentTime);
        else bed.current?.holdDuck(true);
      };
      a.onended = () => {
        if (token.current !== mine) return;
        stop();
        setIdx(lines.length);
      };
      a.onerror = () => {
        if (token.current !== mine) return;
        stop();
        setToast("The recording could not be played.");
      };
      void a.play().catch(() => token.current === mine && stop());
      return;
    }

    // No working speech engine: step through the lines on a timer instead.
    const readAlong = (from: number) => {
      const rest = lines.slice(from);
      const dur = (l: string) => 1200 + l.length * 70;
      rest.forEach((_l, i) => {
        const at = rest.slice(0, i).reduce((t, l) => t + dur(l), 0);
        setTimeout(() => token.current === mine && setIdx(from + i), at);
      });
      const total = rest.reduce((t, l) => t + dur(l), 0);
      setTimeout(() => {
        if (token.current !== mine) return;
        stop();
        setIdx(lines.length);
      }, total);
    };

    if (!canSpeak) {
      readAlong(0);
      return;
    }

    const synth = window.speechSynthesis;
    let failed = false;
    const voice = synth.getVoices().find((v) => v.voiceURI === voiceURI);
    lines.forEach((text, i) => {
      const u = new SpeechSynthesisUtterance(text);
      if (voice) {
        u.voice = voice;
        u.lang = voice.lang;
      }
      u.rate = 0.82;
      u.pitch = 0.95;
      u.onstart = () => {
        if (token.current !== mine) return;
        setIdx(i);
        bed.current?.holdDuck(true);
      };
      u.onend = () => token.current === mine && bed.current?.holdDuck(false);
      u.onerror = (e) => {
        // cancel() reports these two; anything else means the engine failed.
        if (failed || token.current !== mine || e.error === "canceled" || e.error === "interrupted") return;
        failed = true; // every queued line reports its own error; fall back once
        synth.cancel();
        setCanSpeak(false);
        readAlong(i);
      };
      if (i === lines.length - 1) {
        u.onend = () => {
          if (token.current !== mine) return;
          stop();
          setIdx(lines.length);
        };
      }
      synth.speak(u);
    });
  }, [canSpeak, lines, made, music, stop, voiceURI, volume]);

  // One request writes the script and records it. If recording is off, over
  // its limits or fails, the free fallback still gives the visitor something:
  // a template script in the device's own voice.
  const run = useRef(0);
  const generate = async (v: number) => {
    stop();
    const mine = ++run.current;
    const aid = newAttemptId();
    attemptId.current = aid;
    attemptBuild.current = "";
    setStage("making");
    setNote("");
    setIdx(-1);
    let next: Made | null = null;
    let written: string[] | null = null;
    // Repetition was asked for but could not be built: "voice" when the voice
    // cannot loop, "build" when this recording could not be cut into a loop.
    let noLoop: "" | "voice" | "build" = "";
    let why = "";
    let scriptReason: string | undefined;
    // Mix voices on: each new recording takes the next voice in the set.
    const mixing = readMixOn();
    const voice = mixing ? resolveVoice(peekMixVoice()) : studioVoice;
    setMakingVoice(voice);
    try {
      const res = await fetch("/api/manifest", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Attempt-Id": aid },
        body: JSON.stringify({
          want: want.trim(),
          name: name.trim(),
          voiceId: voice.id,
          variant: v,
          pace: readPaceChoice(),
          tone: readToneChoice(),
          speedStep: readSpeedStepChoice(),
          cadenceStep: readCadenceStepChoice(),
          repeat: repeatMin > 0,
          ...(scriptMode === "exact" ? { scriptMode: "exact" } : {}),
        }),
      });
      if (res.ok) {
        const packed = atob(res.headers.get("X-Script") ?? "");
        const made = JSON.parse(new TextDecoder().decode(Uint8Array.from(packed, (c) => c.charCodeAt(0))));
        if (!Array.isArray(made) || !made.every((l) => typeof l === "string")) throw new Error("bad script");
        const audio = await res.blob();
        attemptBuild.current = res.headers.get("X-Build") ?? "";
        const scriptSource = res.headers.get("X-Script-Source") ?? "";
        scriptReason = res.headers.get("X-Script-Reason") ?? undefined;
        const titleB64 = res.headers.get("X-Title");
        const serverTitle = titleB64 ? new TextDecoder().decode(Uint8Array.from(atob(titleB64), (c) => c.charCodeAt(0))) || undefined : undefined;
        const base = {
          voiceId: resolveVoice(res.headers.get("X-Voice-Id")).id,
          voiceName: resolveVoice(res.headers.get("X-Voice-Id")).name,
          source: scriptSource,
          ...(res.headers.get("X-Voice-Route") === "adult" ? { voiceRoute: "adult" as const } : {}),
          ...(serverTitle ? { title: serverTitle } : {}),
        };
        // Programming mode: the server recorded the refrain after the script.
        const refrainB64 = res.headers.get("X-Refrain");
        const refrain = refrainB64 ? new TextDecoder().decode(Uint8Array.from(atob(refrainB64), (c) => c.charCodeAt(0))) : "";
        const allStarts = refrain ? readStarts(res.headers.get("X-Line-Starts"), made.length + 1) : undefined;
        const allEnds = refrain ? readEnds(res.headers.get("X-Line-Ends"), made.length + 1) : undefined;
        const session =
          refrain && allStarts
            ? await composeSession({ audio, scriptLines: made, starts: allStarts, refrain, minutes: repeatMin, bellOn }).catch(() => null)
            : null;
        // "skipped": the voice can loop, but this take's refrain was left out.
        const skipped = res.headers.get("X-Repeat") === "skipped";
        noLoop = repeatMin > 0 && !session ? (refrain || skipped ? "build" : "voice") : "";
        // The loop could not be built from a recording that has the refrain at
        // its end: play and keep the script alone, without that last line.
        const plain =
          !session && refrain && allStarts ? await scriptOnly(audio, allStarts[made.length]).catch(() => null) : null;
        next = session
          ? {
              ...base,
              lines: session.lines,
              url: session.url,
              starts: session.starts,
              saveUrl: session.saveUrl,
              saveLines: made,
              speech: session.speech,
              ...(allStarts ? scriptTiming(allStarts, allEnds, made.length) : {}),
            }
          : {
              ...base,
              lines: made,
              url: plain ?? URL.createObjectURL(audio),
              starts: plain && allStarts ? trimmedShares(allStarts, made.length, allStarts[made.length]) : readStarts(res.headers.get("X-Line-Starts"), made.length),
              ends: plain && allStarts && allEnds ? trimmedShares(allEnds, made.length, allStarts[made.length]) : readEnds(res.headers.get("X-Line-Ends"), made.length),
            };
      } else {
        const j = (await res.json().catch(() => null)) as { error?: string; lines?: unknown } | null;
        why = j?.error ?? "Recording is not available just now.";
        written = scriptLines(j?.lines);
      }
    } catch {
      why = "The recording could not be made just now.";
    }
    if (run.current !== mine) {
      if (next) URL.revokeObjectURL(next.url);
      if (next?.saveUrl) URL.revokeObjectURL(next.saveUrl);
      return;
    }
    if (next && mixing) {
      advanceMix();
      refreshNextVoice();
    }
    setMade(next);
    setFallback(next ? null : written);
    setSavedId("");
    setNote(
      !next
        ? written
          ? `${why} Here is your script in your device's own voice.`
          : `${why} Here is a general version in your device's own voice.`
        : [
            next.voiceRoute === "adult" ? "Using the adult voice for this recording." : "",
            next.source === "template" ? noteForReason(scriptReason) : next.source === "exact" ? "Your words, spoken to you." : "",
            noLoop === "voice"
              ? `${next.voiceName}'s recordings cannot be looped, so this plays without the repetition. Choose another voice in Settings to repeat it.`
              : noLoop === "build"
                ? "The repetition could not be built this time, so this plays the script alone."
                : "",
          ]
            .filter(Boolean)
            .join(" "),
    );
    setEditScript((next?.saveLines ?? next?.lines ?? written ?? []).join("\n"));
    setRrError("");
    setPrevMade(null);
    if (next) { setRrVoiceId(next.voiceId); setRrVoiceName(next.voiceName); setInitRrVoiceId(next.voiceId); }
    setStage("player");
  };

  const rerecordEdit = async () => {
    if (rrLock.current) return;
    const lines = linesFromText(editScript);
    if (!lines.length || !made) return;
    rrLock.current = true;
    stop();
    setRrRunning(true);
    setRrError("");
    try {
      const res = await fetch("/api/rerecord", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Attempt-Id": newAttemptId() },
        body: JSON.stringify({ lines, voiceId: rrVoiceId || made.voiceId, speedStep, cadenceStep }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string; code?: string } | null;
        setRrError(rrErrorMessage(j?.code, j?.error));
        return;
      }
      const blob = await res.blob();
      const newUrl = URL.createObjectURL(blob);
      const usedVoice = resolveVoice(res.headers.get("X-Voice-Id"));
      const newMade: Made = {
        ...made,
        lines,
        url: newUrl,
        voiceId: usedVoice.id,
        voiceName: usedVoice.name,
        starts: readStarts(res.headers.get("X-Line-Starts"), lines.length),
        ends: readEnds(res.headers.get("X-Line-Ends"), lines.length),
        saveLines: undefined,
        saveUrl: undefined,
        saveStarts: undefined,
        saveEnds: undefined,
        speech: undefined,
      };
      // Keep the old URL alive so Undo can restore it; revocation happens on undo or on
      // the next re-record (at which point prevMade is replaced below).
      if (prevMade) {
        URL.revokeObjectURL(prevMade.url);
        if (prevMade.saveUrl) URL.revokeObjectURL(prevMade.saveUrl);
      }
      setPrevMade(made);
      setMade(newMade);
      setRrVoiceId(newMade.voiceId); setRrVoiceName(newMade.voiceName); setInitRrVoiceId(newMade.voiceId);
      setEditScript(lines.join("\n"));
      if (savedId) {
        try {
          const store = await resolveStore();
          const audio = await (await fetch(newUrl)).blob();
          await store.saveManifestation(
            { id: savedId, title: newMade.source === "template" ? (note || newMade.voiceName) : (newMade.title ?? displayTitle(toYouStatement(want))), want: want.trim(), firstName: name.trim(), lines, voiceId: usedVoice.id, voiceName: usedVoice.name, hasAudio: true, createdAt: Date.now(), updatedAt: Date.now(), ...(newMade.starts ? { lineStarts: newMade.starts } : {}), ...(newMade.ends ? { lineEnds: newMade.ends } : {}) },
            audio,
          );
        } catch { /* library save failure is non-fatal: in-memory audio still plays */ }
      }
    } catch {
      setRrError("The recording could not be made just now.");
    } finally {
      rrLock.current = false;
      setRrRunning(false);
    }
  };

  const undoRerecord = () => {
    if (!prevMade) return;
    const old = prevMade;
    URL.revokeObjectURL(made?.url ?? "");
    setMade(old);
    setEditScript((old.saveLines ?? old.lines).join("\n"));
    setPrevMade(null);
    setRrError("");
    if (savedId) {
      void (async () => {
        try {
          const store = await resolveStore();
          const kept = savedRecording(old);
          const audio = await (await fetch(kept.url)).blob();
          await store.saveManifestation(
            { id: savedId, title: old.source === "template" ? FALLBACK_TITLE : (old.title ?? displayTitle(toYouStatement(want))), want: want.trim(), firstName: name.trim(), lines: old.saveLines ?? old.lines, voiceId: old.voiceId, voiceName: old.voiceName, hasAudio: true, createdAt: Date.now(), updatedAt: Date.now(), ...(kept.starts ? { lineStarts: kept.starts } : {}), ...(kept.ends ? { lineEnds: kept.ends } : {}) },
            audio,
          );
        } catch { /* non-fatal */ }
      })();
    }
  };

  const create = () => {
    if (!want.trim()) return;
    if (used >= FREE_ANON_GENERATIONS) {
      setGate(true);
      return;
    }
    setGate(false);
    setShared(false);
    setVariant(0);
    const n = used + 1;
    setUsed(n);
    writeCount(n);
    void generate(0);
  };

  const newVariation = () => {
    stop();
    if (used >= FREE_ANON_GENERATIONS) {
      setGate(true);
      return;
    }
    const n = used + 1;
    setUsed(n);
    writeCount(n);
    const v = (variant + 1) % VARIANT_COUNT;
    setVariant(v);
    void generate(v);
  };

  const share = async () => {
    const u = new URL(window.location.origin);
    u.searchParams.set("w", want.trim());
    if (name.trim()) u.searchParams.set("n", name.trim());
    try {
      if (navigator.share) await navigator.share({ title: made?.title ?? displayTitle(toYouStatement(want)), url: u.toString() });
      else {
        await navigator.clipboard.writeText(u.toString());
        setToast("Link copied.");
      }
    } catch {
      setToast("Could not share from this browser.");
    }
    setTimeout(() => setToast(""), 2500);
  };

  // Keeps this result in the library on this device: script, title and recording.
  const save = async () => {
    if (saving || savedId) return;
    setSaving(true);
    try {
      const kept = made ? savedRecording(made) : null;
      const audio = kept ? await (await fetch(kept.url)).blob() : null;
      const now = Date.now();
      const id = newId();
      await (await resolveStore()).saveManifestation(
        {
          id,
          title: made?.source === "template" ? FALLBACK_TITLE : made ? (made.title ?? displayTitle(toYouStatement(want))) : FALLBACK_TITLE,
          want: want.trim(),
          firstName: name.trim(),
          lines: made?.saveLines ?? lines,
          voiceId: made?.voiceId ?? "",
          voiceName: made?.voiceName ?? "Device voice",
          speedStep,
          cadenceStep,
          hasAudio: !!audio,
          createdAt: now,
          updatedAt: now,
          ...(kept?.starts ? { lineStarts: kept.starts } : {}),
          ...(kept?.ends ? { lineEnds: kept.ends } : {}),
        },
        audio,
      );
      setSavedId(id);
      setToast("Saved to your library.");
    } catch {
      setToast("Could not save on this device.");
    }
    setSaving(false);
    setTimeout(() => setToast(""), 2500);
  };

  const goToPlaylist = async () => {
    if (!savedId) await save();
    nextRouter.push(LIBRARY_WEB_ROUTE);
  };

  const reset = () => {
    stop();
    run.current++;
    setMade(null);
    setFallback(null);
    setNote("");
    writeCount(0);
    setUsed(0);
    setGate(false);
    setShared(false);
    setStage("form");
    window.history.replaceState(null, "", "/");
  };

  const left = Math.max(0, FREE_ANON_GENERATIONS - used);

  if (stage === "form") {
    return (
      <>
        <Onboarding />
        <h1>Type what you want. Hear it as already yours.</h1>
        <p className="lede">
          {shared ? "Someone shared this wish with you. Tap Create to hear it. " : ""}
          No sign-up. One tap. A short affirmation written and recorded for you.
        </p>
        <NevilleQuotesFade />
        <div className="card">
          <label htmlFor="want">What is already yours?</label>
          <p className="small muted" style={{ fontStyle: "italic", margin: "2px 0 6px" }}>
            To feel I will be is to confess I am not. — Neville Goddard, Feeling Is the Secret.
          </p>
          <textarea
            id="want"
            value={want}
            maxLength={280}
            placeholder="I am calm and confident when I speak"
            onChange={(e) => editWant(e.target.value)}
          />
          <div className="chips" aria-label="Examples">
            {EXAMPLES.map((e) => (
              <button key={e} type="button" className="chip" onClick={() => editWant(e)}>
                {e}
              </button>
            ))}
          </div>
          <div className="row">
            <div>
              <label htmlFor="name">Your first name (optional)</label>
              <input
                id="name"
                type="text"
                value={name}
                maxLength={40}
                autoComplete="given-name"
                placeholder="Tim"
                onChange={(e) => editName(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="voice">Device voice, only if recording fails</label>
              <select
                id="voice"
                value={voiceURI}
                disabled={!voices.length}
                onChange={(e) => setVoiceURI(e.target.value)}
              >
                {!voices.length && <option>Browser default</option>}
                {voices.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="row" role="radiogroup" aria-label="Voice">
            <span className="small muted">Voice</span>
            {serverVoices.map((v) => (
              <span key={v.id} style={{ display: "inline-flex", gap: "2px", alignItems: "center" }}>
                <button
                  type="button"
                  className={`chip${studioVoice.id === v.id ? " active" : ""}`}
                  aria-pressed={studioVoice.id === v.id}
                  onClick={() => { writeVoiceChoice(v.id); refreshNextVoice(); }}
                >
                  {v.name}
                </button>
                <button
                  type="button"
                  className="chip"
                  aria-label={`${playingVoice === v.id ? "Stop" : "Play"} ${v.name} sample`}
                  onClick={() => toggleSample(v.id, v.sample)}
                  style={{ minWidth: "2em" }}
                >
                  {playingVoice === v.id ? "■" : "▶"}
                </button>
              </span>
            ))}
            <Link className="chip" href="/settings#voice" title="Mix voices or choose from the full list">
              More
            </Link>
          </div>
          <div className="row">
            <div>
              <label htmlFor="repeat">Repetition after the script</label>
              <select
                id="repeat"
                value={repeatMin}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setRepeatMin(n);
                  writeRepeatMinutes(n);
                }}
              >
                {REPEAT_MINUTES.map((m) => (
                  <option key={m} value={m}>
                    {m === 0 ? "Off" : `${m} min`}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="check">
                <input
                  type="checkbox"
                  checked={bellOn}
                  disabled={repeatMin === 0}
                  onChange={(e) => {
                    setBellOn(e.target.checked);
                    writeBellOn(e.target.checked);
                  }}
                />{" "}
                A soft bell between repetitions
              </label>
            </div>
          </div>
          {repeatMin > 0 && (
            <p className="small muted">
              After the script, a short phrase from it repeats for {repeatMin} min, then it closes. Repetition helps the
              new idea settle in, especially at first.
            </p>
          )}
          <div className="row">
            <span className="small muted">Script</span>
            <button
              type="button"
              className={`chip${scriptMode === "enhance" ? " active" : ""}`}
              aria-pressed={scriptMode === "enhance"}
              onClick={() => setScriptMode("enhance")}
            >
              Enhance with AI
            </button>
            <button
              type="button"
              className={`chip${scriptMode === "exact" ? " active" : ""}`}
              aria-pressed={scriptMode === "exact"}
              onClick={() => setScriptMode("exact")}
            >
              Exactly my words
            </button>
          </div>
          <div className="row">
            <span className="small muted">Speed</span>
            {SPEED_OPTIONS.map((o) => (
              <button
                key={o.id}
                type="button"
                className={`chip${speedStep === o.id ? " active" : ""}`}
                aria-pressed={speedStep === o.id}
                onClick={() => setSpeedStep(o.id as SpeedStep)}
              >
                {o.label}
              </button>
            ))}
          </div>
          {paceSupport(nextVoice) === "ignores" && (
            <p className="small muted">{nextVoice.name} keeps its own pace; pauses are adjustable.</p>
          )}
          <div className="row">
            <span className="small muted">Pauses</span>
            {CADENCE_OPTIONS.map((o) => (
              <button
                key={o.id}
                type="button"
                className={`chip${cadenceStep === o.id ? " active" : ""}`}
                aria-pressed={cadenceStep === o.id}
                onClick={() => setCadenceStep(o.id as CadenceStep)}
              >
                {o.label}
              </button>
            ))}
          </div>
          <button className="btn primary block" disabled={!want.trim()} onClick={create}>
            Create my manifestation
          </button>
          <p className="banner">
            {left > 0
              ? `${left} free ${left === 1 ? "creation" : "creations"} left without an account.`
              : "You have used your free creations."}{" "}
            {used > 0 && (
              <button className="chip" onClick={reset}>
                Reset demo
              </button>
            )}
          </p>
          {gate && <Gate />}
        </div>
      </>
    );
  }

  if (stage === "making") {
    return (
      <>
        <h1>Making it yours…</h1>
        <p className="lede">This takes up to half a minute. Keep this page open.</p>
        <WaitingPhrasesWeb />
      </>
    );
  }

  return (
    <>
      <h1>{made?.source === "template" ? FALLBACK_TITLE : (made?.title ?? displayTitle(toYouStatement(want)))}</h1>
      <p className="lede">
        {idx >= lines.length ? "Finished. Play it again, or try a new variation." : "Tap play, close your eyes."}
      </p>
      {note && <p className="small muted">{note}</p>}
      {!made && attemptId.current ? (
        <p className="small muted">
          Code: {codeRef(attemptId.current)}{" "}
          <button
            className="chip"
            onClick={() => void navigator.clipboard.writeText(copyLine(attemptId.current, attemptBuild.current)).catch(() => undefined)}
          >
            Copy
          </button>
        </p>
      ) : null}

      <div
        className={`player-hero${playing ? " is-playing" : ""}`}
        style={{ "--h1": hue, "--h2": (hue + 60) % 360, "--h3": (hue + 300) % 360 } as React.CSSProperties}
      >
        <div className="player-bg" />
        <span
          aria-live="polite"
          aria-atomic="true"
          style={{
            position: "absolute", width: 1, height: 1,
            padding: 0, margin: "-1px", overflow: "hidden",
            clip: "rect(0,0,0,0)", whiteSpace: "nowrap", borderWidth: 0,
          }}
        >
          {idx < lines.length ? lines[idx] : (lines.length > 0 ? CLOSING : "")}
        </span>
        <div className="player-script" ref={scriptContainerRef}>
          {lines.map((line, i) => {
            const cls =
              idx >= lines.length ? "done" :
              i < idx ? "past" :
              i === idx ? "now" :
              "coming";
            return (
              <div
                key={i}
                className={`player-line ${cls}`}
                ref={(el) => { lineRefs.current[i] = el; }}
              >
                {line}
              </div>
            );
          })}
          {idx >= lines.length && lines.length > 0 && (
            <div className="player-line done" style={{ marginTop: "16px", textAlign: "center", fontStyle: "italic", fontSize: "14px" }}>
              {CLOSING}
            </div>
          )}
        </div>
      </div>

      <div className="controls" style={{ justifyContent: "center", marginTop: "20px" }}>
        {playing ? (
          <button className="btn primary" onClick={stop} style={{ minWidth: "140px" }}>
            ■ Stop
          </button>
        ) : (
          <button className="btn primary" onClick={play} style={{ minWidth: "140px" }}>
            ▶ {idx >= lines.length ? "Play again" : "Play"}
          </button>
        )}
        <button className="btn sm" onClick={newVariation}>
          Write a new script
        </button>
        <button className="btn sm" onClick={share}>
          Share
        </button>
        {savedId ? (
          <Link className="btn sm" href={`/library/${savedId}`}>
            ✓ Saved
          </Link>
        ) : (
          <button className="btn sm" onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        )}
        <button className="btn sm" onClick={goToPlaylist} disabled={saving}>
          {playlistLabel(savedId)}
        </button>
        <button
          className="btn sm ghost"
          aria-pressed={music}
          onClick={() => {
            setMusic((m) => !m);
            if (playing) stop();
          }}
        >
          Music: {music ? "on" : "off"}
        </button>
        {music && (
          <label className="small muted volume">
            <span className="sr-only">Music volume</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={volume}
              aria-label="Music volume"
              onChange={(e) => {
                const v = Number(e.target.value);
                setVolume(v);
                writeMusicVolume(v);
                bed.current?.setVolume(v);
              }}
            />
          </label>
        )}
      </div>
      <div className="toast" role="status">
        {toast}
      </div>
      {!made && !canSpeak && (
        <p className="small muted">
          This browser has no built-in speech, so the lines are shown in time instead.
        </p>
      )}

      {rrRunning ? (
        <div>
          <p className="small muted">Recording in progress. This takes up to half a minute.</p>
          <WaitingPhrasesWeb />
        </div>
      ) : (
        <>
          {/* Voice and pace for re-record */}
          <div className="controls" style={{ flexWrap: "wrap", gap: "6px" }}>
            <span className="small muted">Re-record voice:</span>
            {serverVoices.map((v) => (
              <button
                key={v.id}
                type="button"
                className={`chip${rrVoiceId === v.id ? " active" : ""}`}
                aria-pressed={rrVoiceId === v.id}
                onClick={() => { setRrVoiceId(v.id); setRrVoiceName(v.name); }}
              >{v.name}</button>
            ))}
          </div>
          <div className="controls" style={{ flexWrap: "wrap", gap: "6px" }}>
            <span className="small muted">Speed:</span>
            {SPEED_OPTIONS.map((o) => (
              <button key={o.id} type="button" className={`chip${speedStep === o.id ? " active" : ""}`} aria-pressed={speedStep === o.id} onClick={() => setSpeedStep(o.id as SpeedStep)}>{o.label}</button>
            ))}
            <span className="small muted">Pauses:</span>
            {CADENCE_OPTIONS.map((o) => (
              <button key={o.id} type="button" className={`chip${cadenceStep === o.id ? " active" : ""}`} aria-pressed={cadenceStep === o.id} onClick={() => setCadenceStep(o.id as CadenceStep)}>{o.label}</button>
            ))}
          </div>
          {/* Editable script */}
          <p className="small muted">✏ Edit and re-record — edits are recorded exactly as written.</p>
          <textarea
            className="script-edit"
            aria-label="Script"
            value={editScript}
            disabled={playing}
            onChange={(e) => { setEditScript(e.target.value); setRrError(""); }}
          />
          {charOverage(editScript) > 0 && (
            <p className="small muted" role="alert">{charOverage(editScript)} character{charOverage(editScript) !== 1 ? "s" : ""} to cut.</p>
          )}
          {(editEnablesRerecord(lines, editScript) || rrVoiceId !== initRrVoiceId) && (
            <div className="controls">
              <button className="btn sm primary" onClick={() => void rerecordEdit()} disabled={playing || charOverage(editScript) > 0}>
                {rrButtonLabel(editEnablesRerecord(lines, editScript), rrVoiceId !== initRrVoiceId, rrVoiceName, false, "", false, "")}
              </button>
              {prevMade && (
                <button className="btn sm ghost" onClick={undoRerecord}>
                  Undo
                </button>
              )}
            </div>
          )}
          {prevMade && !editEnablesRerecord(lines, editScript) && rrVoiceId === initRrVoiceId && (
            <div className="controls">
              <button className="btn sm ghost" onClick={undoRerecord}>
                Undo re-record
              </button>
            </div>
          )}
          {rrError && <p className="small muted" role="alert">{rrError}</p>}
        </>
      )}

      <p className="small muted">
        {made
          ? `Recorded in the voice of ${made.voiceName}. ${savedId ? "Saved in your library." : "Not kept unless you tap Save."}`
          : "Read by your device's own voice. Nothing was recorded."}
      </p>

      {(gate || idx >= lines.length || left === 0) && <Gate />}

      <p className="banner">
        <button
          className="chip"
          onClick={() => {
            stop();
            run.current++;
            setStage("form");
            setShared(false);
          }}
        >
          ← Create another
        </button>{" "}
        <button className="chip" onClick={reset}>
          Reset demo
        </button>
      </p>
    </>
  );
}

function Gate() {
  return (
    <div className="gate">
      <h3>Keep this, in a voice you choose</h3>
      <p className="muted">
        A free account saves your manifestations and plays them back to back, on any device. A
        subscription adds studio voices, daily variations, images and music.
      </p>
      <Link className="btn primary" href="/account">
        Create a free account
      </Link>
    </div>
  );
}
