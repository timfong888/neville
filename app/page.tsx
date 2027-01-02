"use client";

import { FIXED_VOICE_HEADERS } from "@/lib/adult/voiceContract";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { displayTitle, hashOf, toYouStatement, VARIANT_COUNT } from "@/lib/script";
import { FALLBACK_TITLE, isPlatformRefusal, noteForReason } from "@/lib/create";
import { newAttemptId, codeRef, copyLine } from "@/lib/attemptId";
import { anonymousTelemetryId } from "@/lib/anonymousTelemetryId";
import { FREE_ANON_GENERATIONS } from "@/lib/architecture";
import { readCount, writeCount, reserveCount, rollbackCount, watchCount } from "@/lib/freeCountStore";
import Link from "next/link";
import { useRouter as useNextRouter } from "next/navigation";
import { DEFAULT_VOICE_ID, describeVoice, resolveVoice, voiceBlurb } from "@/lib/voices";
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
import { startingDraft, wantCount, wantOver, writeDraft } from "@/lib/draftStore";
import { followClock, lineStarts } from "@/lib/audio";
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
import EditableTitle from "@/app/components/EditableTitle";

/** The account's own reason a save was refused (a storage limit, for one); a device or network error is not for people. */
const saveReason = (e: unknown) => (e instanceof Error && e.name === "Error" ? e.message : "Could not save on this device.");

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
  const [made, setMade] = useState<Made | null>(null);
  const [renamedTitle, setRenamedTitle] = useState("");
  const [editingTitle, setEditingTitle] = useState(false);
  const [savingTitle, setSavingTitle] = useState(false);
  const [note, setNote] = useState("");
  // Generation failed: stay on the form, never a device-voice player.
  const [refusal, setRefusal] = useState<{ message: string; signIn: boolean } | null>(null);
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

  // The voice chosen in Settings.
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
  const [fixedVoice, setFixedVoice] = useState<{ id: string; name: string } | null>(null);
  const activeFixedVoice = made?.voiceRoute === "adult" ? { id: made.voiceId, name: made.voiceName } : null;
  const [voiceStatus, setVoiceStatus] = useState<"loading" | "ready" | "error">("loading");
  const loadVoices = useCallback(async () => {
    setVoiceStatus("loading");
    try {
      const response = await fetch("/api/voices", { cache: "no-store", headers: FIXED_VOICE_HEADERS });
      if (!response.ok) throw new Error("Voice lookup failed");
      const d = await response.json() as VoicesResponse;
      if (!Array.isArray(d.voices) || (d.voiceRoute === "adult" && !d.fixedVoice?.name)) throw new Error("Missing voice metadata");
      setServerVoices(d.voices.filter((v) => v.generate));
      setFixedVoice(d.voiceRoute === "adult" ? d.fixedVoice! : null);
      setVoiceStatus("ready");
    } catch {
      setVoiceStatus("error");
    }
  }, []);
  useEffect(() => { void loadVoices(); }, [loadVoices]);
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
  // Where the voice speaks in the current recording, so the music can dip under it.
  const speech = useRef<Segment[]>([]);
  useEffect(() => {
    setVolume(readMusicVolume());
    const choice = readMusicChoice();
    setMusic(choice !== "none");
    prefetchMusic(choice);
  }, []);

  const lines = made?.lines ?? [];
  const hue = useMemo(() => hashOf(want + variant) % 360, [want, variant]);
  useEffect(() => watchCount(setUsed), []);
  // Free counter and shared links.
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
  }, []);

  // Leaving the page always ends playback and the music bed.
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

  const stop = useCallback(() => {
    token.current++;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    audio.current?.pause();
    audio.current = null;
    bed.current?.stop();
    bed.current = null;
    setPlaying(false);
  }, []);

  // Mobile browsers require audio to start from a user gesture.
  const play = useCallback(() => {
    if (!made) return;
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
      followClock(a, () => {
        if (token.current !== mine || !a.duration) return;
        const at = a.currentTime / a.duration;
        let i = 0;
        while (i + 1 < starts.length && starts[i + 1] <= at) i++;
        setIdx(i);
      });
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

  }, [lines, made, music, stop, volume]);

  // Only a completed recording can enter the player.
  const run = useRef(0);
  const generate = async (v: number) => {
    stop();
    const mine = ++run.current;
    setSavingTitle(false);
    const aid = newAttemptId();
    attemptId.current = aid;
    attemptBuild.current = "";
    setStage("making");
    setNote("");
    setRefusal(null);
    setIdx(-1);
    let next: Made | null = null;
    // Repetition was asked for but could not be built: "voice" when the voice
    // cannot loop, "build" when this recording could not be cut into a loop.
    let noLoop: "" | "voice" | "build" = "";
    let why = "";
    let signIn = false;
    let restoreAttempt = false;
    let scriptReason: string | undefined;
    // Mix voices on: each new recording takes the next voice in the set.
    const mixing = !fixedVoice && readMixOn();
    const voice = fixedVoice ? { ...studioVoice, ...fixedVoice } : mixing ? resolveVoice(peekMixVoice()) : studioVoice;
    setMakingVoice(voice);
    try {
      const res = await fetch("/api/manifest", {
        method: "POST",
        headers: { ...FIXED_VOICE_HEADERS, "X-Neville-Disclosed-Voice": fixedVoice?.id ?? "standard", "Content-Type": "application/json", "X-Attempt-Id": aid, "X-Neville-Anonymous-Id": anonymousTelemetryId() },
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
      attemptBuild.current = res.headers.get("X-Build") ?? "";
      if (res.ok) {
        const packed = atob(res.headers.get("X-Script") ?? "");
        const made = JSON.parse(new TextDecoder().decode(Uint8Array.from(packed, (c) => c.charCodeAt(0))));
        if (!Array.isArray(made) || !made.every((l) => typeof l === "string")) throw new Error("bad script");
        const audio = await res.blob();
        const scriptSource = res.headers.get("X-Script-Source") ?? "";
        scriptReason = res.headers.get("X-Script-Reason") ?? undefined;
        const titleB64 = res.headers.get("X-Title");
        const serverTitle = titleB64 ? new TextDecoder().decode(Uint8Array.from(atob(titleB64), (c) => c.charCodeAt(0))) || undefined : undefined;
        const base = {
          voiceId: describeVoice(res.headers.get("X-Voice-Id")).id,
          voiceName: describeVoice(res.headers.get("X-Voice-Id")).name,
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
        const j = (await res.json().catch(() => null)) as { error?: string; code?: string; reason?: string; fixedVoice?: { id: string; name: string } | null } | null;
        why = j?.error ?? "Recording is not available just now.";
        if (j?.code === "voice_route_changed") {
          setFixedVoice(j.fixedVoice ?? null);
          setVoiceStatus("ready");
        }
        signIn = res.status === 401 && j?.code === "sign_in_required";
        restoreAttempt = signIn || j?.code === "voice_route_changed" || isPlatformRefusal(j?.code, j?.reason) ||
          (j?.code !== "not_recordable" && j?.code !== "content_policy" &&
            (res.status === 429 || res.status >= 500 || j?.code === "voice_failed" || j?.code === "timeout" || j?.code === "adult_voice_provider_unavailable"));
      }
    } catch {
      why = "The recording could not be made just now.";
      restoreAttempt = true;
    }
    if (run.current !== mine) {
      if (next) URL.revokeObjectURL(next.url);
      if (next?.saveUrl) URL.revokeObjectURL(next.saveUrl);
      return;
    }
    if (!next) {
      if (restoreAttempt) {
        void rollbackCount(used + 1).then(setUsed);
      }
      setMade(null);
      setEditScript("");
      setRefusal({ message: why, signIn });
      setStage("form");
      return;
    }
    if (next && mixing) {
      advanceMix();
      refreshNextVoice();
    }
    setMade(next);
    setRenamedTitle("");
    setSavedId("");
    setNote(
      [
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
    setEditScript((next.saveLines ?? next.lines).join("\n"));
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
        headers: { ...FIXED_VOICE_HEADERS, "Content-Type": "application/json", "X-Attempt-Id": newAttemptId(), "X-Neville-Anonymous-Id": anonymousTelemetryId() },
        body: JSON.stringify({ lines, originalLines: made.saveLines ?? made.lines, hasUnrecordedEdit: false, originalVoiceId: made.voiceId, voiceId: activeFixedVoice?.id || rrVoiceId || made.voiceId, speedStep, cadenceStep, tone: readToneChoice() }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string; code?: string } | null;
        setRrError(rrErrorMessage(j?.code, j?.error));
        return;
      }
      const blob = await res.blob();
      const newUrl = URL.createObjectURL(blob);
      const usedVoice = describeVoice(res.headers.get("X-Voice-Id"));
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
            { id: savedId, title: renamedTitle || (newMade.source === "template" ? FALLBACK_TITLE : (newMade.title ?? displayTitle(toYouStatement(want)))), want: want.trim(), firstName: name.trim(), lines, voiceId: usedVoice.id, voiceName: usedVoice.name, hasAudio: true, createdAt: Date.now(), updatedAt: Date.now(), ...(newMade.starts ? { lineStarts: newMade.starts } : {}), ...(newMade.ends ? { lineEnds: newMade.ends } : {}) },
            audio,
          );
        } catch (e) {
          setRrError(`The new recording plays here but was not saved. ${saveReason(e)}`);
        }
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
            { id: savedId, title: renamedTitle || (old.source === "template" ? FALLBACK_TITLE : (old.title ?? displayTitle(toYouStatement(want)))), want: want.trim(), firstName: name.trim(), lines: old.saveLines ?? old.lines, voiceId: old.voiceId, voiceName: old.voiceName, hasAudio: true, createdAt: Date.now(), updatedAt: Date.now(), ...(kept.starts ? { lineStarts: kept.starts } : {}), ...(kept.ends ? { lineEnds: kept.ends } : {}) },
            audio,
          );
        } catch { /* non-fatal */ }
      })();
    }
  };

  // Counting waits for the other tabs, so a second tap meanwhile must not count twice.
  const counting = useRef(false);
  const takeFreeCount = async () => {
    if (counting.current) return false;
    counting.current = true;
    const reservation = await reserveCount(used, FREE_ANON_GENERATIONS);
    counting.current = false;
    setUsed(reservation.count);
    if (!reservation.reserved) setGate(true);
    return reservation.reserved;
  };

  const create = async () => {
    if (voiceStatus !== "ready" || refusal?.signIn || !want.trim() || wantOver(want)) return;
    if (!(await takeFreeCount())) return;
    setGate(false);
    setShared(false);
    setVariant(0);
    void generate(0);
  };

  const newVariation = async () => {
    if (rrLock.current) return;
    stop();
    if (!(await takeFreeCount())) return;
    const v = (variant + 1) % VARIANT_COUNT;
    setVariant(v);
    void generate(v);
  };

  // Keeps this result in the library on this device: script, title and recording.
  const save = async (): Promise<boolean> => {
    if (saving || savedId) return !!savedId;
    let ok = false;
    setSaving(true);
    try {
      const kept = made ? savedRecording(made) : null;
      const audio = kept ? await (await fetch(kept.url)).blob() : null;
      const now = Date.now();
      const id = newId();
      await (await resolveStore()).saveManifestation(
        {
          id,
          title: renamedTitle || (made?.source === "template" ? FALLBACK_TITLE : made ? (made.title ?? displayTitle(toYouStatement(want))) : FALLBACK_TITLE),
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
      ok = true;
    } catch (e) {
      setToast(saveReason(e));
    }
    setSaving(false);
    setTimeout(() => setToast(""), ok ? 2500 : 10_000);
    return ok;
  };

  const goToPlaylist = async () => {
    if (!(await save())) return;
    nextRouter.push(LIBRARY_WEB_ROUTE);
  };

  const reset = () => {
    stop();
    run.current++;
    setSavingTitle(false);
    setMade(null);
    setNote("");
    setRefusal(null);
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
        <h1>Write Your I AM</h1>
        {shared && <p className="lede">Someone shared this wish with you. Tap Create to hear it.</p>}
        <NevilleQuotesFade />
        {refusal && (
          <>
            <p className="banner" role="alert">
              {refusal.message}{" "}
              {refusal.signIn
                ? <Link className="chip" href="/account">Sign in</Link>
                : <button className="chip" disabled={voiceStatus !== "ready" || !want.trim() || wantOver(want) > 0} onClick={create}>Try again</button>}
            </p>
            {attemptId.current && (
              <p className="small muted">
                Code: {codeRef(attemptId.current)}{" "}
                <button
                  className="chip"
                  onClick={() => void navigator.clipboard.writeText(copyLine(attemptId.current, attemptBuild.current)).catch(() => undefined)}
                >
                  Copy
                </button>
              </p>
            )}
          </>
        )}
        <div className="card">
          <textarea
            id="want"
            aria-label="Write Your I AM"
            value={want}
            placeholder="I am calm and confident when I speak"
            onChange={(e) => editWant(e.target.value)}
          />
          <p className="small muted" style={wantOver(want) ? { color: "var(--warn)" } : undefined}>{wantCount(want)}</p>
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
          </div>
          {voiceStatus !== "ready" ? (
            <p className="small muted" role="status">
              {voiceStatus === "error" ? <>Could not check your recording voice. <button className="chip" onClick={() => void loadVoices()}>Retry voice lookup</button></> : "Checking your recording voice…"}
            </p>
          ) : fixedVoice ? (
            <p className="small muted">Voice fixed for your account: {fixedVoice.name}</p>
          ) : <div className="row" role="radiogroup" aria-label="Voice">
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
          </div>}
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
          {paceSupport(fixedVoice ? describeVoice(fixedVoice.id) : nextVoice) === "ignores" && (
            <p className="small muted">{fixedVoice?.name ?? nextVoice.name} keeps its own pace; pauses are adjustable.</p>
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
          <button className="btn primary block" disabled={voiceStatus !== "ready" || refusal?.signIn || !want.trim() || wantOver(want) > 0} onClick={create}>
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

  const current = idx >= 0 && idx < lines.length ? lines[idx] : null;
  const playerTitle = renamedTitle || (made?.source === "template" ? FALLBACK_TITLE : (made?.title ?? displayTitle(toYouStatement(want))));
  const renameTitle = async (title: string) => {
    const mine = run.current;
    setSavingTitle(true);
    try {
      if (savedId) {
        const store = await resolveStore();
        await store.renameManifestation(savedId, title);
      }
      if (run.current === mine) setRenamedTitle(title);
    } finally {
      if (run.current === mine) setSavingTitle(false);
    }
  };

  return (
    <>
      <EditableTitle title={playerTitle} onSave={renameTitle} disabled={saving || savingTitle || rrRunning} onEditingChange={setEditingTitle} />
      <p className="lede">
        {idx >= lines.length ? "Finished. Play it again, or try a new variation." : "Tap play, close your eyes."}
      </p>
      {note && <p className="small muted">{note}</p>}

      <div
        className={`visual${playing ? " playing" : ""}`}
        style={
          {
            "--h1": hue,
            "--h2": (hue + 60) % 360,
            "--h3": (hue + 300) % 360,
          } as React.CSSProperties
        }
      >
        <div className="blob" />
        <div className="line" aria-live="polite">
          {current ?? (idx >= lines.length ? CLOSING : (lines[0] ?? ""))}
        </div>
      </div>

      <div className="controls">
        {playing ? (
          <button className="btn primary" onClick={stop}>
            ■ Stop
          </button>
        ) : (
          <button className="btn primary" onClick={play}>
            ▶ {idx >= lines.length ? "Play again" : "Play"}
          </button>
        )}
        <button className="btn sm" onClick={newVariation} disabled={rrRunning}>
          Write a new script
        </button>
        {savedId ? (
          <Link className="btn sm" href={`/library/${savedId}`}>
            ✓ Saved
          </Link>
        ) : (
          <button className="btn sm" onClick={save} disabled={saving || editingTitle || savingTitle}>
            {saving ? "Saving…" : "Save"}
          </button>
        )}
        <button className="btn sm" onClick={goToPlaylist} disabled={saving || editingTitle || savingTitle}>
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

      {rrRunning ? (
        <div>
          <p className="small muted">Recording in progress. This takes up to half a minute.</p>
          <WaitingPhrasesWeb />
        </div>
      ) : (
        <>
          {/* Voice and pace for re-record */}
          {activeFixedVoice ? <p className="small muted">Voice fixed for your account: {activeFixedVoice.name}</p> : <div className="controls" style={{ flexWrap: "wrap", gap: "6px" }}>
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
          </div>}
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
          {(editEnablesRerecord(lines, editScript) || (!activeFixedVoice && rrVoiceId !== initRrVoiceId)) && (
            <div className="controls">
              <button className="btn sm primary" onClick={() => void rerecordEdit()} disabled={playing || editingTitle || savingTitle || charOverage(editScript) > 0}>
                {rrButtonLabel(editEnablesRerecord(lines, editScript), rrVoiceId !== initRrVoiceId, rrVoiceName, false, "", false, "")}
              </button>
              {prevMade && (
                <button className="btn sm ghost" onClick={undoRerecord} disabled={editingTitle || savingTitle}>
                  Undo
                </button>
              )}
            </div>
          )}
          {prevMade && !editEnablesRerecord(lines, editScript) && rrVoiceId === initRrVoiceId && (
            <div className="controls">
              <button className="btn sm ghost" onClick={undoRerecord} disabled={editingTitle || savingTitle}>
                Undo re-record
              </button>
            </div>
          )}
          {rrError && <p className="small muted" role="alert">{rrError}</p>}
        </>
      )}

      {made && (
        <p className="small muted">
          Recorded in the voice of {made.voiceName}. {savedId ? "Saved in your library." : "Not kept unless you tap Save."}
        </p>
      )}

      {(gate || idx >= lines.length || left === 0) && <Gate />}

      <p className="banner">
        <button
          className="chip"
          onClick={() => {
            stop();
            run.current++;
            setSavingTitle(false);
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
