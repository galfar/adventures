import type { GameView } from '../shared/engine/game.ts';

/** Reading aloud with the voices of the reader's own device. Nothing is downloaded. */

type Voice = Pick<SpeechSynthesisVoice, 'lang' | 'localService' | 'default'>;

/**
 * The best voice for a language. Undefined when there is none: a Czech story read by an
 * English voice is no help to anybody. Voices in the device come first, as they work offline.
 */
export function pickVoice<V extends Voice>(voices: V[], language: string): V | undefined {
  // Android writes `cs_CZ`.
  const tag = (lang: string) => lang.toLowerCase().replaceAll('_', '-');
  const wanted = tag(language);
  const base = wanted.split('-')[0];
  const score = (voice: V) => (tag(voice.lang) === wanted ? 4 : 0) + (voice.localService ? 2 : 0) + (voice.default ? 1 : 0);
  return voices.filter((voice) => tag(voice.lang).split('-')[0] === base).sort((a, b) => score(b) - score(a))[0];
}

/** Text without the marks for bold and italic, and without pictures a voice would describe. */
function plain(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*|\*(.+?)\*/gs, (_, bold?: string, italic?: string) => bold ?? italic ?? '')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
    .trim();
}

/**
 * What to read, in pieces with a pause between them: the whole page with its choices, or
 * only what the last command told the player.
 */
export function spokenParts(view: GameView, onlyNew: boolean): string[] {
  const messages = (notices: GameView['notices']) => notices.flatMap((n) => (n.kind === 'message' ? [n.text] : []));
  const parts = onlyNew
    ? messages(view.notices)
    : [
        view.page.title ?? '',
        ...view.texts,
        ...view.log.flatMap((entry) => messages(entry.notices)),
        ...view.actions.filter((action) => action.enabled).map((action) => action.label),
      ];
  // Short pieces also avoid browsers that stop in the middle of a long text.
  return parts.flatMap((part) => part.split(/\n\s*\n/)).map(plain).filter((part) => part !== '');
}

export class Speech {
  private readonly language: string;
  private readonly onChange: () => void;
  /** Goes up with every start and stop, so that late events of old speech are ignored. */
  private turn = 0;
  speaking = false;

  constructor(language: string, onChange: () => void) {
    this.language = language;
    this.onChange = onChange;
    // Some browsers only begin to load the voices when first asked.
    this.synth?.getVoices();
    // The browser would go on talking after the page is gone.
    window.addEventListener('pagehide', () => this.stop());
  }

  private get synth(): SpeechSynthesis | undefined {
    return 'speechSynthesis' in window ? window.speechSynthesis : undefined;
  }

  /** Whether this device can read the story. An empty list may only mean "still loading". */
  get available(): boolean {
    const voices = this.synth?.getVoices();
    return !!voices && (voices.length === 0 || pickVoice(voices, this.language) !== undefined);
  }

  /** Reads the pieces, instead of whatever is being read now. */
  speak(parts: string[]): void {
    this.stop();
    const { synth } = this;
    if (!synth || parts.length === 0 || !this.available) return;
    const turn = this.turn;
    const voice = pickVoice(synth.getVoices(), this.language);
    const finished = () => {
      if (turn === this.turn) this.setSpeaking(false);
    };
    parts.forEach((part, i) => {
      const utterance = new SpeechSynthesisUtterance(part);
      utterance.lang = voice?.lang ?? this.language;
      if (voice) utterance.voice = voice;
      if (i === parts.length - 1) utterance.onend = finished;
      utterance.onerror = finished;
      synth.speak(utterance);
    });
    this.setSpeaking(true);
  }

  stop(): void {
    this.turn++;
    if (!this.speaking) return;
    this.synth?.cancel();
    this.setSpeaking(false);
  }

  private setSpeaking(speaking: boolean): void {
    this.speaking = speaking;
    this.onChange();
  }
}
