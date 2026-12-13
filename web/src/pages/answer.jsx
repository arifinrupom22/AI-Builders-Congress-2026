/**
 * One AI Teacher answer, on its own page.
 *
 * Asking and reading are different jobs. The ask page holds the composer and the
 * list of questions already asked; this page holds exactly one answer, the
 * question it belongs to, and the evidence behind it. Nothing else competes for
 * the column: no scrolling thread, no question list above it, no composer
 * between the student and the explanation.
 *
 * The page is reached as `#/chat/answer?session=<id>&m=<message index>`.
 * `read=1` asks for the answer to be spoken as soon as it opens, and `fresh=1`
 * marks an answer that was just written, so only that one is typed out.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { serverText } from '../lib/serverText.js';
import { useApp } from '../store/AppContext.jsx';
import { navigate } from '../lib/router.jsx';
import { Icon } from '../components/Icons.jsx';
import { RichText } from '../lib/markdown.jsx';
import { Badge, Button, Card, EmptyState, ErrorPanel, Spinner, SourceCard } from '../components/ui.jsx';
import {
  VOICE_LANGUAGE_OPTIONS,
  preferredSpeechLanguage,
  primeSpeechSynthesis,
  rememberedVoiceLanguage,
  rememberVoiceLanguage,
  requestMicrophoneAccess,
  pauseSpeaking,
  resumeSpeaking,
  speakText,
  speechLanguageFor,
  speechRecognitionSupported,
  speechSynthesisSupported,
  startDictation,
  stopSpeaking,
} from '../lib/voice.js';
import { formatRelative, pluralise, truncate } from '../lib/format.js';
import { bilingual } from '../lib/i18n.js';
import { shouldOfferImage } from '../lib/imageRelevance.js';

const NO_BANGLA_VOICE = {
  en: 'This browser has no Bangla speech voice available. Enable a Bangla voice in your browser or operating-system speech settings to read Bangla answers aloud. English speech may still be available.',
  bn: 'এই ব্রাউজারে বাংলা পড়ে শোনানোর কণ্ঠ নেই। বাংলায় উত্তর শুনতে ব্রাউজার বা অপারেটিং সিস্টেমের স্পিচ সেটিংসে বাংলা কণ্ঠ চালু করুন। ইংরেজি কণ্ঠ কাজ করতে পারে।',
};

const KIND_LABELS = {
  grounded: { tone: 'success', label: 'Grounded in your material', bn: 'আপনার উপকরণ থেকে যাচাই করা' },
  general: { tone: 'neutral', label: 'General knowledge', bn: 'সাধারণ জ্ঞান' },
  chat: { tone: 'neutral', label: 'Conversation', bn: 'কথোপকথন' },
  insufficient_material: {
    tone: 'warning',
    label: 'Your material does not cover this',
    bn: 'আপনার উপকরণে এটি নেই',
  },
  no_materials: { tone: 'warning', label: 'Library empty', bn: 'লাইব্রেরি খালি' },
  ai_unavailable: {
    tone: 'warning',
    label: 'The AI service did not answer',
    bn: 'এআই সেবা উত্তর দিতে পারেনি',
  },
  // A misspelled technical word that is equally close to two terms: the server
  // asked which one the student meant instead of guessing.
  clarification: {
    tone: 'warning',
    label: 'Please confirm the technical term',
    bn: 'প্রযুক্তিগত শব্দটি নিশ্চিত করুন',
  },
  practice: { tone: 'success', label: 'Practice from your material', bn: 'আপনার উপকরণ থেকে অনুশীলন' },
  practice_unavailable: {
    tone: 'warning',
    label: 'Could not build a supported question',
    bn: 'সমর্থিত প্রশ্ন তৈরি করা যায়নি',
  },
};

/**
 * The citation viewer.
 *
 * Before this, a citation opened a text snippet and told the student to go to
 * My Materials. Now the stored original PDF is fetched with the session's own
 * headers (an iframe cannot send Authorization) and shown at the cited page,
 * with page navigation, fit modes and full screen. A non-PDF source shows the
 * cited passage and a link to the library instead of pretending to be a PDF.
 */
function SourceModal({ citation, onClose }) {
  const { language } = useApp();
  const bn = language === 'bn';
  const [file, setFile] = useState(null);
  const [fileState, setFileState] = useState('idle'); // idle | loading | ready | not_pdf | error
  const [fileError, setFileError] = useState(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState('page-width');
  const [maximised, setMaximised] = useState(false);
  const urlRef = useRef(null);
  const panelRef = useRef(null);

  const close = useCallback(() => onClose?.(), [onClose]);

  useEffect(() => {
    if (!citation) return undefined;
    setPage(citation.pageNumber || 1);
    setFile(null);
    setFileError(null);
    setFileState('loading');
    const controller = new AbortController();
    api
      .materialFile(citation.materialId, { signal: controller.signal })
      .then((blob) => {
        if (blob.type !== 'application/pdf') {
          setFileState('not_pdf');
          return;
        }
        const url = URL.createObjectURL(blob);
        urlRef.current = url;
        setFile(url);
        setFileState('ready');
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        setFileError(err);
        setFileState('error');
      });
    return () => {
      controller.abort();
      if (urlRef.current) {
        URL.revokeObjectURL(urlRef.current);
        urlRef.current = null;
      }
    };
  }, [citation]);

  useEffect(() => {
    if (!citation) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [citation, close]);

  if (!citation) return null;

  const lastPage = citation.pageCount && citation.pageCount > 0 ? citation.pageCount : null;
  const viewerUrl = file ? `${file}#page=${page}&zoom=${zoom}` : null;
  const go = (next) => setPage(Math.max(1, lastPage ? Math.min(lastPage, next) : next));

  /**
   * Full screen, with a CSS fallback.
   *
   * Some embedded browsers refuse `requestFullscreen` even after a real click.
   * The button must still do something in that case, so the panel expands to
   * the whole viewport instead of appearing broken.
   */
  const toggleFullscreen = async () => {
    const panel = panelRef.current;
    if (!panel) return;
    // The CSS expansion is applied first and is the guaranteed behaviour.
    // Native full screen is a bonus: some embedded browsers reject it even
    // after a real click, and the button must still expand the viewer.
    const next = !maximised;
    setMaximised(next);
    try {
      if (next && !document.fullscreenElement) await panel.requestFullscreen?.();
      else if (!next && document.fullscreenElement) await document.exitFullscreen?.();
    } catch {
      /* the expanded panel is already filling the viewport */
    }
  };

  return (
    <div className="modal modal--viewer" role="dialog" aria-modal="true" aria-label={`Source ${citation.id}`}>
      <button type="button" className="modal__scrim" aria-label="Close source" onClick={close} />
      <div
        className={`modal__panel modal__panel--viewer${maximised ? ' is-maximised' : ''}`}
        ref={panelRef}
      >
        <header className="modal__head">
          <div>
            <span className="modal__eyebrow">
              {bn ? `উদ্ধৃত প্যাসেজ ${citation.id}` : `Retrieved passage ${citation.id}`}
            </span>
            <h2 className="modal__title">{citation.documentName}</h2>
            <p className="modal__sub">
              {bn ? 'পৃষ্ঠা' : 'page'} {citation.pageNumber}
              {citation.heading ? ` · ${citation.heading}` : ''}
              {typeof citation.relevance === 'number' ? ` · ${bn ? 'প্রাসঙ্গিকতা' : 'relevance'} ${citation.relevance.toFixed(2)}` : ''}
            </p>
          </div>
          <div className="row-actions">
            {fileState === 'ready' ? (
              <>
                <Button variant="ghost" size="sm" icon="chevronLeft" aria-label={bn ? 'আগের পৃষ্ঠা' : 'Previous page'} onClick={() => go(page - 1)} disabled={page <= 1}>
                  {bn ? 'আগের' : 'Prev'}
                </Button>
                <label className="viewer-page">
                  <span className="sr-only">{bn ? 'পৃষ্ঠা নম্বর' : 'Page number'}</span>
                  <input
                    type="number"
                    min="1"
                    max={lastPage ?? undefined}
                    value={page}
                    onChange={(event) => go(Number(event.target.value) || 1)}
                    className="ls-input viewer-page__input"
                  />
                </label>
                <Button variant="ghost" size="sm" icon="chevronRight" iconRight={undefined} aria-label={bn ? 'পরের পৃষ্ঠা' : 'Next page'} onClick={() => go(page + 1)} disabled={Boolean(lastPage && page >= lastPage)}>
                  {bn ? 'পরের' : 'Next'}
                </Button>
                <select
                  className="ls-input viewer-zoom"
                  value={zoom}
                  aria-label={bn ? 'জুম' : 'Zoom'}
                  onChange={(event) => setZoom(event.target.value)}
                >
                  <option value="page-width">{bn ? 'প্রস্থে ফিট' : 'Fit width'}</option>
                  <option value="page-fit">{bn ? 'পৃষ্ঠায় ফিট' : 'Fit page'}</option>
                  <option value="page-actual">100%</option>
                  <option value="150">150%</option>
                </select>
                <Button
                  variant="ghost"
                  size="sm"
                  icon="external"
                  onClick={() => window.open(`${file}#page=${page}`, '_blank', 'noopener')}
                >
                  {bn ? 'নতুন ট্যাব' : 'New tab'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={toggleFullscreen}
                  aria-pressed={maximised}
                >
                  {bn ? 'পূর্ণ পর্দা' : 'Full screen'}
                </Button>
              </>
            ) : null}
            <Button variant="ghost" size="sm" icon="close" onClick={close} autoFocus>
              {bn ? 'বন্ধ' : 'Close'}
            </Button>
          </div>
        </header>

        {fileState === 'loading' ? (
          <p className="modal__sub" role="status">
            {bn ? 'মূল নথি লোড হচ্ছে…' : 'Loading the original document…'}
          </p>
        ) : null}

        {fileState === 'error' ? (
          <Alert tone="warning" title={bn ? 'মূল নথি খোলা যায়নি' : 'The original document could not be opened'}>
            <p>
              {fileError?.message ??
                (bn
                  ? 'নথিটি খোলা যায়নি। নিচে উদ্ধৃত প্যাসেজটি দেখা যাচ্ছে।'
                  : 'The document could not be opened. The cited passage is shown below.')}
            </p>
          </Alert>
        ) : null}

        {fileState === 'not_pdf' ? (
          <p className="modal__sub">
            {bn
              ? 'এই উৎসটি PDF নয়, তাই পৃষ্ঠা দেখানো যাচ্ছে না। নিচে উদ্ধৃত প্যাসেজটি দেখা যাচ্ছে।'
              : 'This source is not a PDF, so there is no page to show. The cited passage is below.'}
          </p>
        ) : null}

        {fileState === 'ready' && viewerUrl ? (
          <iframe title={`${citation.documentName} · page ${page}`} src={viewerUrl} className="source-viewer__frame" />
        ) : null}

        <p className="modal__text">{citation.snippet}</p>
        <p className="muted-xs">
          {bn
            ? 'উত্তরটি শুধু এই লেখাটুকু ব্যবহারের অনুমতি পেয়েছিল। পৃষ্ঠা নম্বর মূল PDF-এর সঙ্গে মিলে যায়।'
            : 'The answer was allowed to use exactly this text. The page number matches the original PDF.'}
        </p>
      </div>
    </div>
  );
}

const SCOPE_LABELS = {
  selected: { en: 'Selected documents', bn: 'নির্বাচিত নথি' },
  all: { en: 'All ready material', bn: 'সব প্রস্তুত উপকরণ' },
  material_ai: { en: 'Material + AI teacher', bn: 'উপকরণ + AI শিক্ষক' },
  material: { en: 'Material only', bn: 'শুধু উপকরণ থেকে' },
  general: { en: 'General knowledge', bn: 'সাধারণ জ্ঞান' },
};

/**
 * One generated practice question. Multiple-choice sets can be answered before
 * the key is released; open questions reveal their cited answer on request.
 * Nothing here is fetched: the answer and its source arrived with the turn.
 */
function PracticeCard({ practice, citations, onOpenSource, bn }) {
  const [chosen, setChosen] = useState({});
  const [revealed, setRevealed] = useState({});
  const questions = practice?.questions ?? [];
  if (questions.length === 0) return null;

  const citationFor = (question) =>
    citations.find((citation) => citation.id === question.source?.citationId) ?? null;

  return (
    <section className="practice-card" aria-label={bn ? 'অনুশীলন প্রশ্ন' : 'Practice questions'}>
      {questions.map((question, index) => {
        const isOpen = !Array.isArray(question.options) || question.options.length === 0;
        const show = !practice.hidden || revealed[index];
        const picked = chosen[index];
        const citation = citationFor(question);
        return (
          <article className="practice-card__item" key={question.id ?? index}>
            <p className="practice-card__count">
              {bn ? `প্রশ্ন ${index + 1}` : `Question ${index + 1}`}
              {practice.topic ? ` · ${practice.topic}` : ''}
            </p>
            <h3 className="practice-card__prompt">{question.prompt}</h3>
            {isOpen ? null : (
              <ol className="practice-card__options">
                {question.options.map((option, optionIndex) => {
                  const stateClass = !show
                    ? ''
                    : optionIndex === question.answerIndex
                      ? ' is-correct'
                      : optionIndex === picked
                        ? ' is-wrong'
                        : '';
                  return (
                    <li key={optionIndex}>
                      <button
                        type="button"
                        className={`practice-card__option${stateClass}`}
                        aria-pressed={picked === optionIndex}
                        disabled={show}
                        onClick={() => setChosen((current) => ({ ...current, [index]: optionIndex }))}
                      >
                        <span className="practice-card__letter">{String.fromCharCode(65 + optionIndex)}</span>
                        <span>{option}</span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}

            {!show && !isOpen ? (
              <Button
                size="sm"
                variant="secondary"
                icon="check"
                disabled={picked === undefined}
                onClick={() => setRevealed((current) => ({ ...current, [index]: true }))}
              >
                {bn ? 'উত্তর জমা দিন ও দেখুন' : 'Submit and show answer'}
              </Button>
            ) : null}

            {!show ? (
              <Button
                size="sm"
                variant="secondary"
                icon="eye"
                onClick={() => setRevealed((current) => ({ ...current, [index]: true }))}
              >
                {bn ? 'উত্তর দেখুন' : 'Show answer'}
              </Button>
            ) : (
              <div className="practice-card__answer">
                <p>
                  <strong>{bn ? 'সঠিক উত্তর:' : 'Correct answer:'}</strong>{' '}
                  {isOpen
                    ? question.answer
                    : `${String.fromCharCode(65 + question.answerIndex)}. ${question.options[question.answerIndex]}`}
                </p>
                <p>
                  <strong>{bn ? 'ব্যাখ্যা:' : 'Explanation:'}</strong> {question.explanation}
                </p>
                {citation ? (
                  <button
                    type="button"
                    className="source-chip"
                    onClick={() => onOpenSource(citation)}
                  >
                    <Icon name="quote" size={13} />
                    <span>
                      {citation.documentName}
                      {citation.pageNumber ? ` · ${bn ? 'পৃষ্ঠা' : 'page'} ${citation.pageNumber}` : ''}
                    </span>
                  </button>
                ) : null}
              </div>
            )}
            {!show ? (
              <p className="muted-xs">
                {bn ? 'উত্তর লুকানো আছে। আগে নিজে উত্তর দিন।' : 'The answer is hidden. Try it yourself first.'}
              </p>
            ) : null}
          </article>
        );
      })}
    </section>
  );
}

function AnswerMeta({ message }) {
  const { language } = useApp();
  const bn = language === 'bn';
  const kind = KIND_LABELS[message.kind] ?? null;
  const scope = SCOPE_LABELS[message.scope] ?? null;
  const webSources = message.live?.results ?? [];
  return (
    <div className="answer__meta">
      {kind ? <Badge tone={kind.tone}>{bn ? kind.bn : kind.label}</Badge> : null}
      {scope ? (
        <Badge tone="neutral" icon="library">
          {bn ? scope.bn : scope.en}
        </Badge>
      ) : null}
      <Badge
        tone={message.generationMode === 'live' ? 'success' : 'neutral'}
        icon={message.generationMode === 'instant' ? 'check' : message.generationMode === 'live' ? 'sparkles' : 'shield'}
      >
        {message.generationMode === 'instant'
          ? bn
            ? 'সঙ্গে সঙ্গে উত্তর'
            : 'Instant reply'
          : message.generationMode === 'live'
            ? bn
              ? 'মডেলের উত্তর'
              : 'Model answer'
            : bn
              ? 'উপকরণ থেকে নেওয়া উত্তর'
              : 'Local extractive answer'}
      </Badge>
      {message.mode ? (
        <span className="msg__mode">
          {bilingual(
            String(message.mode).replace(/_/g, ' '),
            {
              simple: 'সহজ',
              step_by_step: 'ধাপে ধাপে',
              exam_prep: 'পরীক্ষার প্রস্তুতি',
              key_points: 'মূল পয়েন্ট',
              summary: 'সারাংশ',
            }[message.mode] ?? String(message.mode).replace(/_/g, ' '),
          )}
        </span>
      ) : null}
      {webSources.length ? (
        <Badge tone="success" icon="globe">
          Live web
        </Badge>
      ) : null}
      <span className="msg__time">{formatRelative(message.createdAt)}</span>
    </div>
  );
}

export default function AnswerPage({ route }) {
  const { notify, config, language } = useApp();
  const bn = language === 'bn';
  const sessionParam = route?.params?.get('session');
  const requestedIndex = Number(route?.params?.get('m'));
  const fresh = route?.params?.get('fresh') === '1';
  const wantsRead = route?.params?.get('read') === '1';

  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(Boolean(sessionParam));
  const [error, setError] = useState(null);
  const [source, setSource] = useState(null);
  const [speakingId, setSpeakingId] = useState(null);
  const [speechPaused, setSpeechPaused] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState(null);
  const [reveal, setReveal] = useState(null);
  // One picture per answer: a real Commons image where one exists, otherwise a
  // generated diagram. Loaded after the answer, so text never waits for it.
  const [picture, setPicture] = useState(null);
  // The picture is shown from an object URL: an <img> request cannot carry the
  // Firebase ID token, so the image is fetched with the API headers instead.
  const [pictureSrc, setPictureSrc] = useState(null);
  const [followUp, setFollowUp] = useState('');
  const [asking, setAsking] = useState(false);
  // The follow-up answer as it is written, shown while the student waits.
  const [liveFollowUp, setLiveFollowUp] = useState('');
  // The voice language is one setting for both directions: it is what the
  // browser listens in and what it reads answers out in, so asking a follow-up
  // and hearing the answer do not disagree about the language.
  const [speechLang, setSpeechLang] = useState(() => rememberedVoiceLanguage());
  const [listening, setListening] = useState(false);
  const [listeningLanguage, setListeningLanguage] = useState(null);
  const [dictationNotice, setDictationNotice] = useState(null);
  const [requestingMic, setRequestingMic] = useState(false);
  const recognitionRef = useRef(null);
  const stoppedByHandRef = useRef(false);
  // One click, one request: a second click while a picture is being made is
  // ignored even if the button is somehow still on screen.
  const imageRequestRef = useRef(false);
  const canSpeak = useMemo(() => speechSynthesisSupported(), []);
  const canDictate = useMemo(() => speechRecognitionSupported(), []);
  const autoReadIndex = useRef(null);

  // One entry per answer, carrying the question it was written for. A session is
  // stored as an alternating list, so the question for an answer is the user
  // message immediately before it.
  const turns = useMemo(() => {
    const out = [];
    let question = null;
    for (const [index, message] of (session?.messages ?? []).entries()) {
      if (message.role === 'user') question = { text: message.content, index };
      else out.push({ answer: message, index, question });
    }
    return out;
  }, [session]);

  const turn = useMemo(() => {
    if (turns.length === 0) return null;
    return turns.find((entry) => entry.index === requestedIndex) ?? turns[turns.length - 1];
  }, [turns, requestedIndex]);

  const position = turn ? turns.findIndex((entry) => entry.index === turn.index) : -1;
  const previous = position > 0 ? turns[position - 1] : null;
  const next = position >= 0 && position < turns.length - 1 ? turns[position + 1] : null;

  const turnHref = useCallback(
    (entry) => `#/chat/answer?session=${encodeURIComponent(sessionParam)}&m=${entry.index}${wantsRead ? '&read=1' : ''}`,
    [sessionParam, wantsRead],
  );

  // Load the session whenever the URL points at a different one. Reloading is
  // deliberate: a follow-up answer is composed by the server first, then this
  // page reads the stored turn, so a reload shows exactly what was saved.
  useEffect(() => {
    if (!sessionParam) {
      setSession(null);
      setError(null);
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const data = await api.getSession(sessionParam);
        if (!cancelled) setSession(data.session);
      } catch (err) {
        if (!cancelled) setError(err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionParam]);

  // A fresh answer is written out a few characters at a time; an answer opened
  // later from the list is shown whole, so the page never re-types history.
  useEffect(() => {
    if (!turn) {
      setReveal(null);
      return;
    }
    const total = String(turn.answer.content ?? '').length;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
    setReveal(fresh && !reduced ? { index: turn.index, shown: 0, total } : null);
  }, [turn?.index, fresh]);

  useEffect(() => {
    if (!reveal || reveal.shown >= reveal.total) return undefined;
    const step = Math.max(3, Math.round(reveal.total / 70));
    const timer = window.setTimeout(() => {
      setReveal((current) =>
        current ? { ...current, shown: Math.min(current.total, current.shown + step) } : current,
      );
    }, 16);
    return () => window.clearTimeout(timer);
  }, [reveal]);

  const stopSpeech = useCallback(() => {
    stopSpeaking();
    setSpeakingId(null);
    setSpeechPaused(false);
  }, []);

  const toggleSpeechPause = useCallback(() => {
    if (speechPaused) {
      if (resumeSpeaking()) setSpeechPaused(false);
    } else if (pauseSpeaking()) {
      setSpeechPaused(true);
    }
  }, [speechPaused]);

  const speak = useCallback(
    (message) => {
      if (!canSpeak) return;
      const id = message.index;
      stopSpeaking();
      setVoiceNotice(null);
      setSpeechPaused(false);
      setSpeakingId(id);
      const started = speakText(message.content, {
        lang: speechLang === 'auto' ? 'auto' : speechLang,
        onEnd: () => {
          setSpeakingId((current) => (current === id ? null : current));
          setSpeechPaused(false);
        },
        onError: () => {
          setSpeakingId(null);
          setSpeechPaused(false);
        },
        onVoiceMissing: (voiceLanguage) => {
          setSpeakingId(null);
          if (String(voiceLanguage).startsWith('bn')) setVoiceNotice(NO_BANGLA_VOICE[language === 'bn' ? 'bn' : 'en']);
          else setVoiceNotice('This browser has no voice installed for this answer, so it cannot be read aloud.');
        },
      });
      if (!started) setSpeakingId(null);
    },
    [canSpeak, language, speechLang],
  );

  // "Read answers aloud" was chosen on the ask page, so the first answer this
  // page opens speaks itself. Each new answer speaks once, never twice.
  useEffect(() => {
    if (!turn || !wantsRead || !canSpeak) return;
    if (autoReadIndex.current === turn.index) return;
    autoReadIndex.current = turn.index;
    speak({ index: turn.index, content: turn.answer.content });
  }, [turn, wantsRead, canSpeak, speak]);

  useEffect(() => {
    primeSpeechSynthesis();
  }, []);

  // Pictures are optional. Opening an answer requests nothing: the answer is
  // text-only until the student presses "Generate image". This effect only
  // clears the previous answer's picture when a different answer is shown, so
  // one answer's picture never appears under another.
  useEffect(() => {
    setPicture(null);
    setPictureSrc(null);
    imageRequestRef.current = false;
  }, [turn?.index]);

  const generateImage = useCallback(() => {
    const content = String(turn?.answer?.content ?? '');
    if (!content || imageRequestRef.current) return;
    // One explicit action, one request. Greetings, refusals and ordinary
    // explanations are never illustrated unless the student asks for it.
    imageRequestRef.current = true;
    setPicture({ state: 'loading' });
    api
      .illustrate({
        // A corrected technical term, not the misspelled word, so a picture
        // search can never return a place for "acurator".
        question: turn.answer?.spelling?.term ?? turn.question?.text ?? '',
        answer: content.slice(0, 1600),
      })
      .then((data) => {
        setPicture(
          data?.illustration
            ? { state: 'ready', illustration: data.illustration }
            : { state: 'none', note: data?.note ?? null },
        );
      })
      .catch(() => setPicture({ state: 'none', note: null }))
      .finally(() => {
        imageRequestRef.current = false;
      });
  }, [turn]);

  // Fetch the illustration with this session's credentials, then show the blob.
  // Without this the figure is a 401 under Firebase authentication, because the
  // browser cannot attach an Authorization header to an <img> request.
  useEffect(() => {
    const imageUrl = picture?.state === 'ready' ? picture.illustration?.imageUrl : null;
    setPictureSrc(null);
    if (!imageUrl) return undefined;
    let created = null;
    const controller = new AbortController();
    api
      .illustrationImage(imageUrl, { signal: controller.signal })
      .then((url) => {
        created = url;
        setPictureSrc(url);
      })
      .catch(() => setPictureSrc(null));
    return () => {
      controller.abort();
      if (created) URL.revokeObjectURL(created);
    };
  }, [picture]);

  // A long answer keeps talking after it scrolls past, so Escape stops it from
  // anywhere on the page, as does the dock that floats while it speaks.
  useEffect(() => {
    if (speakingId === null) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') stopSpeech();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [speakingId, stopSpeech]);

  useEffect(
    () => () => {
      recognitionRef.current?.abort?.();
      stopSpeaking();
    },
    [],
  );

  // Each answer starts at the top of the page, whichever way it was reached.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [turn?.index]);

  const askFollowUp = useCallback(
    async (event, spoken) => {
      event?.preventDefault?.();
      const value = String(spoken ?? followUp).trim();
      if (value.length < 2) {
        notify('Type a question first.', 'warning');
        return;
      }
      if (!session) return;
      setAsking(true);
      setDictationNotice(null);
      setLiveFollowUp('');
      try {
        // Streamed, so the follow-up answer appears while it is written.
        await api.askStream(
          {
            question: value,
            mode: turn?.answer?.mode ?? 'simple',
            length: 'standard',
            // A follow-up keeps the source of the answer being read. Before
            // this it always searched the whole library, so a follow-up to a
            // one-document answer could quote a different PDF.
            scope: turn?.answer?.scope ?? 'all',
            materialIds: turn?.answer?.scope === 'general' ? null : turn?.answer?.materialIds ?? null,
            sessionId: session.id,
          },
          { onDelta: (text) => setLiveFollowUp((current) => current + text) },
        );
        // Read the session back instead of guessing the new index. The stored
        // session on screen can be older than the server's copy, so a guessed
        // index opened the previous answer and the second follow-up looked
        // broken. The newest assistant message is the answer to this question.
        const data = await api.getSession(session.id);
        const updated = data.session;
        setSession(updated);
        const lastAnswer = (updated.messages ?? []).reduce(
          (found, message, index) => (message.role === 'assistant' ? { message, index } : found),
          null,
        );
        setFollowUp('');
        if (!lastAnswer) {
          notify('Your question was saved, but its answer could not be opened. Reload the page.', 'warning');
          return;
        }
        navigate(
          `/chat/answer?session=${encodeURIComponent(session.id)}&m=${lastAnswer.index}${wantsRead ? '&read=1&fresh=1' : '&fresh=1'}`,
        );
      } catch (err) {
        setFollowUp(value);
        setLiveFollowUp('');
        notify(err.message, 'error');
      } finally {
        setAsking(false);
      }
    },
    [followUp, session, turn, wantsRead, notify],
  );

  /**
   * Ask the follow-up by voice.
   *
   * The recognizer writes into the same follow-up box as the keyboard, so a
   * question can be typed, corrected by hand, or spoken and sent in one action —
   * exactly what the ask page does, on the page the answer is being read on.
   */
  const toggleDictation = useCallback(async () => {
    if (listening) {
      stoppedByHandRef.current = true;
      recognitionRef.current?.stop();
      return;
    }
    if (!canDictate) {
      notify('Voice input is not available in this browser. Chrome, Edge and Safari support it.', 'warning');
      return;
    }
    if (requestingMic || asking) return;
    stopSpeech();
    setDictationNotice(null);

    setRequestingMic(true);
    const access = await requestMicrophoneAccess();
    setRequestingMic(false);
    if (!access.ok) {
      setDictationNotice(access.message);
      notify(access.message, 'error');
      return;
    }

    const speechLanguage =
      speechLang === 'auto' ? preferredSpeechLanguage({ draft: followUp, appLanguage: language }) : speechLang;
    let failed = false;
    stoppedByHandRef.current = false;
    const recognition = startDictation({
      language: speechLanguage,
      onInterim: (text) => setFollowUp(text),
      onError: (message) => {
        failed = true;
        setDictationNotice(message);
        notify(message, 'error');
      },
      onEnd: (finalText) => {
        recognitionRef.current = null;
        setListening(false);
        setListeningLanguage(null);
        const transcript = String(finalText ?? '').trim();
        if (transcript.length >= 2) {
          // Read, edit, then send: a misheard word must not become the question.
          setFollowUp(transcript);
          setDictationNotice(
            speechLanguage === 'bn-BD' && speechLanguageFor(transcript) === 'en-US'
              ? 'Transcript ready, but the browser recognised it as English. Try again in Bangla, or edit the text and press Ask.'
              : speechLanguage === 'en-US' && speechLanguageFor(transcript) === 'bn-BD'
                ? 'Transcript ready, but the browser recognised it as Bangla. Try again in English, or edit the text and press Ask.'
                : 'Transcript ready. Check the text, edit anything the browser misheard, then press Ask.',
          );
        } else if (!failed && !stoppedByHandRef.current) {
          setDictationNotice(
            'No speech was heard. Check that a microphone is connected and allowed for this site, then try again.',
          );
        }
      },
    });
    if (recognition) {
      recognitionRef.current = recognition;
      setListening(true);
      setListeningLanguage(speechLanguage);
    }
  }, [listening, canDictate, requestingMic, asking, speechLang, followUp, language, notify, stopSpeech, askFollowUp]);

  if (!sessionParam) {
    return (
      <div className="page">
        <Card>
          <EmptyState
            icon="teacher"
            title="No answer is open"
            description="Ask a question first, then every answer opens here on its own page."
            action={
              <a className="ls-btn ls-btn--primary ls-btn--md" href="#/chat">
                <Icon name="arrowRight" size={17} />
                <span>Ask the AI Teacher</span>
              </a>
            }
          />
        </Card>
      </div>
    );
  }

  if (loading && !session) {
    return (
      <div className="page">
        <Card>
          <p className="ls-loading__label">
            <Spinner size={16} /> Opening your answer…
          </p>
        </Card>
      </div>
    );
  }

  if (error) {
    return (
      <div className="page">
        <ErrorPanel
          error={error}
          title="That answer could not be opened"
          onRetry={() => window.location.reload()}
        />
        <a className="ls-btn ls-btn--secondary ls-btn--md" href="#/chat">
          <Icon name="chevronLeft" size={17} />
          <span>Back to the AI Teacher</span>
        </a>
      </div>
    );
  }

  if (!turn) {
    return (
      <div className="page">
        <Card>
          <EmptyState
            icon="teacher"
            title="This session has no answers yet"
            description="Ask a question and its answer will open here."
            action={
              <a className="ls-btn ls-btn--primary ls-btn--md" href="#/chat">
                <Icon name="arrowRight" size={17} />
                <span>Ask the AI Teacher</span>
              </a>
            }
          />
        </Card>
      </div>
    );
  }

  const message = turn.answer;
  const webSources = message.live?.results ?? [];
  const webCitations = webSources.map((item) => ({
    id: item.id,
    documentName: item.title,
    pageNumber: null,
    snippet: item.snippet ?? '',
    url: item.url,
  }));
  const citations = [...(message.citations ?? []), ...webCitations];
  const visible = reveal && reveal.index === turn.index ? String(message.content ?? '').slice(0, reveal.shown) : message.content;
  const revealing = Boolean(reveal && reveal.index === turn.index && reveal.shown < reveal.total);
  const speaking = speakingId === turn.index;
  const liveRetrieved = message.live?.retrievedAt
    ? new Date(message.live.retrievedAt).toLocaleTimeString()
    : null;
  const questionText = turn.question?.text ?? 'Your question';
  const retrieval = message.retrieval;

  return (
    <div className="page answer">
      <aside className="answer__rail">
        <Card
          title={bn ? 'এই সেশনে' : 'In this session'}
          subtitle={bn ? `${turns.length}টি উত্তর` : `${turns.length} answer${pluralise(turns.length, '', 's')}`}
        >
          <ol className="answer__turns">
            {turns.map((entry, index) => (
              <li key={entry.index}>
                <a
                  className={`answer__turn${entry.index === turn.index ? ' is-active' : ''}`}
                  href={turnHref(entry)}
                  aria-current={entry.index === turn.index ? 'true' : undefined}
                >
                  <span className="answer__turn-index">{index + 1}</span>
                  <span className="answer__turn-text">
                    {truncate(entry.question?.text ?? bilingual('Answer', 'উত্তর'), 64)}
                  </span>
                </a>
              </li>
            ))}
          </ol>
          <a className="answer__rail-link" href="#/chat">
            <Icon name="plus" size={14} />
            <span>{bn ? 'নতুন প্রশ্ন করুন' : 'Ask a new question'}</span>
          </a>
        </Card>
      </aside>

      <section className="answer__main">
        <Card className="answer__card">
          <header className="answer__head">
            <p className="answer__eyebrow">
              <Icon name="teacher" size={14} />
              <span>{bn ? 'আপনি জিজ্ঞাসা করেছেন' : 'You asked'}</span>
            </p>
            <h2 className="answer__question">{questionText}</h2>
            {message.spelling?.corrections?.length ? (
              <p className="muted-xs answer__spelling">
                {bn ? 'পড়া হয়েছে:' : 'Read as:'}{' '}
                {message.spelling.corrections.map((item) => item.term).join(', ')}
                {message.spelling.subject ? ` · ${message.spelling.subject}` : ''}
              </p>
            ) : null}
            <AnswerMeta message={message} />
          </header>

          <RichText text={visible} citations={citations} onCitation={setSource} className="answer__body" />
          {revealing ? <span className="msg__caret" aria-hidden="true" /> : null}

          {message.practice ? (
            <PracticeCard
              practice={message.practice}
              citations={citations}
              onOpenSource={setSource}
              bn={bn}
            />
          ) : null}

          {message.kind === 'insufficient_material' || message.kind === 'no_materials' ? (
            <div className="row-actions" style={{ marginTop: '0.75rem' }}>
              <Button
                variant="secondary"
                size="sm"
                icon="sparkles"
                onClick={() =>
                  navigate(`/chat?q=${encodeURIComponent(questionText)}&scope=general`)
                }
              >
                {bn ? 'সাধারণভাবে ব্যাখ্যা করো' : 'Explain generally'}
              </Button>
            </div>
          ) : null}

          {shouldOfferImage({ kind: turn?.answer?.kind, question: turn?.question?.text }) &&
          picture?.state !== 'ready' &&
          picture?.state !== 'loading' ? (
            <div className="row-actions" style={{ marginTop: '0.75rem' }}>
              <Button variant="secondary" size="sm" icon="sparkles" onClick={generateImage}>
                {bn ? 'ছবি তৈরি করুন' : 'Generate image'}
              </Button>
              {picture?.state === 'none' ? (
                <span className="muted-xs">
                  {bn ? 'এই উত্তরের জন্য উপযুক্ত ছবি পাওয়া যায়নি।' : 'No suitable picture was found for this answer.'}
                </span>
              ) : null}
            </div>
          ) : null}

          {picture?.state === 'loading' ? (
            <figure className="answer__figure answer__figure--waiting" aria-live="polite">
              <span className="answer__figure-shimmer" aria-hidden="true" />
              <figcaption>
                <Spinner size={14} /> Looking for a picture that explains this…
              </figcaption>
            </figure>
          ) : null}

          {picture?.state === 'ready' ? (
            <figure className={`answer__figure answer__figure--${picture.illustration.kind}`}>
              {pictureSrc ? (
                <img
                  src={pictureSrc}
                  alt={picture.illustration.title || 'Picture for this answer'}
                  decoding="async"
                />
              ) : null}
              <figcaption>
                <span className="answer__figure-caption">{picture.illustration.caption}</span>
                {picture.illustration.pageUrl ? (
                  <a
                    className="answer__figure-link"
                    href={picture.illustration.pageUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    <Icon name="globe" size={13} />
                    <span>Open the original on {picture.illustration.source}</span>
                  </a>
                ) : (
                  <span className="answer__figure-source">
                    <Icon name="sparkles" size={13} />
                    <span>{picture.illustration.source}</span>
                  </span>
                )}
                <span className="answer__figure-credit">{picture.illustration.credit}</span>
              </figcaption>
            </figure>
          ) : null}

          {/* Language, Listen, Speak and Ask stay together in one row. The row
              sits AFTER the answer on purpose: a student reads the answer and
              looks at the picture first, and only then decides what to ask. */}
          <div className="answer__bar" id="answer-follow-up-bar">
            <p className="answer__bar-title">
              <Icon name="send" size={14} />
              <span>{bn ? 'এই উত্তরটি নিয়ে জিজ্ঞাসা করুন' : 'Ask about this answer'}</span>
            </p>
            <div className="answer__bar-voice" role="group" aria-label={bn ? 'কণ্ঠ' : 'Voice'}>
              <label className="answer__voice-lang">
                <Icon name="globe" size={13} />
                <span>{bn ? 'কণ্ঠ' : 'Voice'}</span>
                <select
                  className="ls-input answer__voice-select"
                  value={speechLang}
                  onChange={(event) => {
                    const next = rememberVoiceLanguage(event.target.value);
                    setSpeechLang(next);
                    setVoiceNotice(null);
                    setDictationNotice(null);
                    stopSpeech();
                  }}
                  disabled={listening}
                  title="The language the answer is read in, and the language you speak in"
                >
                  {VOICE_LANGUAGE_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              {canSpeak ? (
                <button
                  type="button"
                  className={`msg__speak answer__speak${speaking ? ' is-active' : ''}`}
                  onClick={() => {
                    if (speaking) {
                      stopSpeech();
                      return;
                    }
                    speak({ index: turn.index, content: message.content });
                  }}
                  aria-pressed={speaking}
                >
                  <Icon name={speaking ? 'stop' : 'speaker'} size={14} />
                  <span>{speaking ? (bn ? 'থামুন' : 'Stop') : bn ? 'শুনুন' : 'Listen'}</span>
                </button>
              ) : null}
              {canSpeak && speaking ? (
                <button
                  type="button"
                  className="msg__speak answer__speak"
                  onClick={toggleSpeechPause}
                  aria-pressed={speechPaused}
                  title={speechPaused ? (bn ? 'পড়া চালিয়ে যান' : 'Resume reading') : bn ? 'পড়া বিরতি দিন' : 'Pause reading'}
                >
                  <Icon name={speechPaused ? 'play' : 'pause'} size={14} />
                  <span>{speechPaused ? (bn ? 'চালিয়ে যান' : 'Resume') : bn ? 'বিরতি' : 'Pause'}</span>
                </button>
              ) : null}
              {canDictate ? (
                <Button
                  variant={listening ? 'danger' : 'secondary'}
                  size="sm"
                  icon={listening ? 'stop' : 'mic'}
                  onClick={toggleDictation}
                  loading={requestingMic}
                  disabled={asking}
                  aria-pressed={listening}
                  title={
                    requestingMic
                      ? 'Waiting for microphone permission'
                      : listening
                        ? 'Stop listening'
                        : 'Ask by voice'
                  }
                >
                  {listening ? (bn ? 'থামুন' : 'Stop') : bn ? 'বলুন' : 'Speak'}
                </Button>
              ) : null}
            </div>
            <form className="answer__bar-ask" onSubmit={askFollowUp}>
              <label className="sr-only" htmlFor="answer-follow-up">
                {bn ? 'আপনার পরের প্রশ্ন' : 'Your follow-up question'}
              </label>
              <input
                id="answer-follow-up"
                className="ls-input answer__bar-input"
                value={followUp}
                maxLength={config?.limits?.chatQuestionMaxChars ?? 2000}
                placeholder={bn ? 'পরের প্রশ্ন লিখুন…' : 'Ask a follow-up…'}
                onChange={(event) => setFollowUp(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    askFollowUp(event);
                  }
                }}
              />
              <Button type="submit" icon="send" loading={asking} disabled={followUp.trim().length < 2}>
                {bn ? 'জিজ্ঞাসা' : 'Ask'}
              </Button>
            </form>
            {listening ? (
              <p className="composer__hint composer__hint--live">
                <Icon name="mic" size={13} /> Listening (
                {(listeningLanguage ?? speechLang) === 'bn-BD'
                  ? 'বাংলা'
                  : (listeningLanguage ?? speechLang) === 'en-US'
                    ? 'English'
                    : 'auto'}
                ) — speak your follow-up. Check the transcript, then press Ask.
              </p>
            ) : null}
            {!listening && dictationNotice ? (
              <p className="composer__hint composer__hint--warn">
                <Icon name="alert" size={13} /> {dictationNotice}
              </p>
            ) : null}
            {voiceNotice ? (
              <p className="composer__hint composer__hint--warn">
                <Icon name="alert" size={13} /> {voiceNotice}
                <button
                  type="button"
                  className="composer__hint-action"
                  onClick={() => speak({ index: turn.index, content: message.content })}
                >
                  Try again
                </button>
              </p>
            ) : null}
          </div>

          {message.citations?.length ? (
            <details className="sources" open>
              <summary>
                <Icon name="quote" size={14} />
                {bn
                  ? `আপনার উপকরণ থেকে ${message.citations.length}টি উৎস`
                  : `${message.citations.length} source${pluralise(message.citations.length, '', 's')} from your material`}
              </summary>
              <div className="sources__grid">
                {message.citations.map((citation) => (
                  <SourceCard key={citation.id} citation={citation} onInspect={setSource} />
                ))}
              </div>
            </details>
          ) : null}

          {webSources.length ? (
            <details className="sources sources--live">
              <summary>
                <Icon name="globe" size={14} />
                {webSources.length} live web source{pluralise(webSources.length, '', 's')}
                {liveRetrieved ? ` · retrieved ${liveRetrieved}` : ''}
              </summary>
              <ul className="live-list">
                {webSources.map((item) => (
                  <li key={item.id}>
                    <a href={item.url} target="_blank" rel="noreferrer noopener">
                      {item.title}
                    </a>
                    <span>
                      {[item.id, item.source, item.publishedAt ? new Date(item.publishedAt).toLocaleString() : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}

          <details className="answer__checks">
            <summary>{bn ? 'এই উত্তরটি কীভাবে যাচাই করা হয়েছে' : 'How this answer was checked'}</summary>
            {message.provenance ? <p className="provenance">{serverText(message.provenance)}</p> : null}
            {message.warnings?.length ? (
              <ul className="warnings">
                {message.warnings.map((warning, index) => (
                  <li key={index}>
                    <Icon name="alert" size={14} />
                    <span>{typeof warning === 'string' ? warning : warning.message}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {retrieval ? (
              <div className="answer__retrieval">
                <div className="retrieval__grid">
                  <span>
                    <strong>{retrieval.passages?.length ?? 0}</strong> passage(s) used
                  </span>
                  <span>
                    <strong>{retrieval.documentsSearched ?? 0}</strong> indexed passage
                    {pluralise(retrieval.documentsSearched ?? 0, '', 's')} searched
                  </span>
                  <span>
                    <strong>{retrieval.minScore ?? '—'}</strong> confidence threshold
                  </span>
                  {retrieval.truncated ? <span className="retrieval__warn">context was truncated to fit the model</span> : null}
                </div>
                {retrieval.unknownTerms?.length ? (
                  <p className="muted-xs">
                    Words your material never uses: {retrieval.unknownTerms.slice(0, 10).join(', ')}
                  </p>
                ) : null}
                {retrieval.closestPassages?.length ? (
                  <ul className="retrieval__candidates">
                    {retrieval.closestPassages.slice(0, 3).map((candidate) => (
                      <li key={candidate.passageId}>
                        closest match: {candidate.documentName} p.{candidate.pageNumber} (score {candidate.score})
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </details>

          <nav className="answer__nav" aria-label="Answers in this session">
            <div className="answer__nav-group">
              {previous ? (
                <a className="ls-btn ls-btn--secondary ls-btn--sm" href={turnHref(previous)}>
                  <Icon name="chevronLeft" size={15} />
                  <span>Previous answer</span>
                </a>
              ) : null}
              {next ? (
                <a className="ls-btn ls-btn--secondary ls-btn--sm" href={turnHref(next)}>
                  <span>Next answer</span>
                  <Icon name="chevronRight" size={15} />
                </a>
              ) : null}
            </div>
            <span className="answer__position">
              Answer {position + 1} of {turns.length}
            </span>
          </nav>
        </Card>

        {asking && liveFollowUp ? (
          <Card className="answer__draft" title="Writing your follow-up answer">
            <div className="chat__live" aria-live="polite">
              <RichText text={liveFollowUp} citations={[]} />
              <span className="msg__caret" aria-hidden="true" />
            </div>
          </Card>
        ) : null}
      </section>

      <SourceModal citation={source} onClose={() => setSource(null)} />

      {/* The answer can be long: while it is read aloud, Stop travels with the
          reader instead of sitting at the top of the page. */}
      {speaking ? (
        <div className="voice-dock" role="status" aria-live="polite">
          <span className="voice-dock__bars" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
          <span className="voice-dock__label">
            {speechPaused ? (bn ? 'পড়া বিরতিতে আছে' : 'Reading paused') : bn ? 'এই উত্তরটি পড়ে শোনানো হচ্ছে' : 'Reading this answer aloud'}
          </span>
          <button
            type="button"
            className="voice-dock__stop"
            onClick={toggleSpeechPause}
            aria-pressed={speechPaused}
          >
            <Icon name={speechPaused ? 'play' : 'pause'} size={13} />
            <span>{speechPaused ? (bn ? 'চালিয়ে যান' : 'Resume') : bn ? 'বিরতি' : 'Pause'}</span>
          </button>
          <button type="button" className="voice-dock__stop" onClick={stopSpeech}>
            <Icon name="stop" size={13} />
            <span>{bn ? 'থামুন' : 'Stop'}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
