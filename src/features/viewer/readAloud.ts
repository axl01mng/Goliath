/**
 * Lecture à voix haute avec la synthèse vocale du système. Seules les voix installées sur
 * l'ordinateur (`localService`) sont utilisées : les voix « en ligne » enverraient le texte du
 * document à un service Internet.
 */
import { t } from "../../i18n";
import { usePrefs } from "../../state/prefs";
import { getTab, toast, useApp } from "../../state/store";
import { pageBlocks } from "../easyread/pageBlocks";
import { ocrAction } from "../ocr/open";
import { goToPage } from "./viewerEvents";

let session = 0;

function synth(): SpeechSynthesis | null {
  return typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null;
}

/** Voix installées localement (la liste se remplit de façon asynchrone au démarrage). */
export async function localVoices(): Promise<SpeechSynthesisVoice[]> {
  const s = synth();
  if (!s) return [];
  let voices = s.getVoices();
  if (voices.length === 0) {
    voices = await new Promise<SpeechSynthesisVoice[]>((resolve) => {
      const done = () => resolve(s.getVoices());
      s.addEventListener("voiceschanged", done, { once: true });
      setTimeout(done, 1500);
    });
  }
  return voices.filter((v) => v.localService);
}

/** Découpe un texte en phrases de longueur raisonnable (les longs énoncés sont parfois coupés). */
export function speechChunks(text: string, max = 220): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.!?…;:]+[.!?…;:]*\s*/g) ?? [clean];
  const out: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    if ((current + sentence).length > max && current) {
      out.push(current.trim());
      current = "";
    }
    if (sentence.length > max) {
      // Phrase très longue : coupure aux espaces.
      let rest = sentence;
      while (rest.length > max) {
        const cut = rest.lastIndexOf(" ", max);
        const at = cut > max / 2 ? cut : max;
        out.push(rest.slice(0, at).trim());
        rest = rest.slice(at);
      }
      current = rest;
    } else {
      current += sentence;
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** Position des énoncés dans le texte d'un paragraphe, pour suivre la lecture à l'écran. */
export function chunkRanges(text: string, max?: number): [number, number][] {
  const ranges: [number, number][] = [];
  let from = 0;
  for (const chunk of speechChunks(text, max)) {
    // Les blancs ont pu être réduits dans l'énoncé : recherche mot à mot.
    const words = chunk.split(" ");
    let start = -1;
    for (const word of words) {
      const at = text.indexOf(word, from);
      if (at < 0) continue;
      if (start < 0) start = at;
      from = at + word.length;
    }
    if (start >= 0) ranges.push([start, from]);
  }
  return ranges;
}

/** Fin du mot qui commence à cette position (le système ne la donne pas toujours). */
export function wordEnd(text: string, at: number, length?: number): number {
  if (length) return Math.min(text.length, at + length);
  const rest = text.slice(at).search(/[\s,.;:!?…»)]/);
  return rest <= 0 ? text.length : at + rest;
}

function speak(text: string, voice: SpeechSynthesisVoice, rate: number, onWord: (from: number, to: number) => void): Promise<void> {
  return new Promise((resolve) => {
    const s = synth()!;
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = rate;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    u.onboundary = (e) => {
      if (e.name === "word" && e.charIndex < text.length) onWord(e.charIndex, wordEnd(text, e.charIndex, e.charLength));
    };
    s.speak(u);
  });
}

/**
 * Lit la page courante, ou le document à partir de la page courante (et du paragraphe indiqué).
 * La phrase et le mot prononcés sont publiés dans l'état, pour la lecture facile.
 */
export async function readAloud(tabId: string, scope: "page" | "document", firstBlock = 0) {
  const s = synth();
  if (!s) {
    toast("error", t("speech.unavailable"));
    return;
  }
  stopReading();
  const my = ++session;
  const voices = await localVoices();
  if (my !== session) return;
  if (voices.length === 0) {
    toast("error", t("speech.noVoice"));
    return;
  }
  const prefs = usePrefs.getState();
  const voice =
    voices.find((v) => v.name === prefs.speechVoice) ??
    voices.find((v) => v.lang.toLowerCase().startsWith(prefs.language)) ??
    voices[0];
  const tab = getTab(tabId);
  if (!tab) return;
  const start = tab.view.page;
  const end = scope === "page" ? start : tab.model.pages.length - 1;
  useApp.setState({ reading: { tabId, page: start, paused: false } });
  let spoken = false;
  for (let i = start; i <= end; i++) {
    if (my !== session) return;
    const blocks = await pageBlocks(tabId, i);
    if (my !== session) return;
    if (blocks.length === 0) continue;
    if (scope === "document" && i !== start) goToPage({ tabId, page: i });
    for (let b = i === start ? firstBlock : 0; b < blocks.length; b++) {
      const { text } = blocks[b];
      // En lecture facile, des énoncés plus courts : c'est la phrase lue qui est surlignée.
      for (const [from, to] of chunkRanges(text, useApp.getState().easyRead ? 110 : undefined)) {
        const place = { tabId, page: i, block: b, from, to };
        useApp.setState((s) => ({ reading: { ...place, paused: s.reading?.paused ?? false, word: null } }));
        await speak(text.slice(from, to), voice, prefs.speechRate, (a, z) => {
          if (my === session) useApp.setState((s) => (s.reading ? { reading: { ...s.reading, word: [from + a, from + z] } } : {}));
        });
        spoken = true;
        if (my !== session) return;
      }
    }
  }
  if (my !== session) return;
  useApp.setState({ reading: null });
  if (!spoken) toast("info", t("speech.noText"), ocrAction());
}

export function stopReading() {
  session++;
  synth()?.cancel();
  if (useApp.getState().reading) useApp.setState({ reading: null });
}

export function togglePauseReading() {
  const s = synth();
  const reading = useApp.getState().reading;
  if (!s || !reading) return;
  if (reading.paused) s.resume();
  else s.pause();
  useApp.setState({ reading: { ...reading, paused: !reading.paused } });
}
