/**
 * My Materials — upload, inspect, search and remove library documents.
 *
 * The page is deliberately explicit about what happened to a file: an upload
 * can succeed, or it can be stored-but-not-indexed, and those are shown as two
 * different outcomes rather than one vague "done".
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useApp } from '../store/AppContext.jsx';
import { useRoute } from '../lib/router.jsx';
import { Icon } from '../components/Icons.jsx';
import PageEmptyState from '../components/PageEmptyState.jsx';
import { MaterialsArt } from '../components/EmptyArt.jsx';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorPanel,
  Field,
  LoadingPanel,
  Spinner,
} from '../components/ui.jsx';
import { formatBytes, formatDate, formatNumber, formatRelative, pluralise, truncate } from '../lib/format.js';
import { bilingual } from '../lib/i18n.js';

const STATUS_TONES = { ready: 'success', processing: 'warning', empty: 'warning', failed: 'danger' };
const STATUS_LABELS = {
  ready: { en: 'Ready to study', bn: 'পড়ার জন্য প্রস্তুত' },
  processing: { en: 'Indexing…', bn: 'সূচিবদ্ধ হচ্ছে…' },
  empty: { en: 'Nothing to study', bn: 'পড়ার মতো কিছু নেই' },
  failed: { en: 'Indexing failed', bn: 'সূচিবদ্ধ করা যায়নি' },
};

/**
 * A scanned PDF has no text layer, so OCR is the one thing that would make it
 * searchable. This is a real, named limitation rather than a generic "empty".
 */
export function needsOcr(material) {
  const codes = (material.warnings ?? []).map((warning) =>
    typeof warning === 'string' ? '' : warning.code ?? '',
  );
  // "OCR needed" means enabling or fixing OCR would help. When OCR already
  // ran and read nothing, the honest label is "nothing to study", not a
  // second request to turn OCR on.
  return codes.includes('no_extractable_text') && !(material.ocr?.failed?.length > 0);
}

/**
 * A text layer that exists but is too damaged to read.
 *
 * The server refuses to index such a file, so it must not be shown as "empty"
 * with a generic message: the learner needs to know the file was kept and that
 * OCR or a clean re-export is the next step.
 */
export function poorTextQuality(material) {
  const codes = (material.warnings ?? []).map((warning) =>
    typeof warning === 'string' ? '' : warning.code ?? '',
  );
  return codes.includes('poor_text_quality') || codes.includes('legacy_bangla_text_layer');
}

/**
 * What the server is doing with a file right now.
 *
 * A long read used to show the single word "Indexing…" for minutes, which
 * looks identical to a stuck job. The page number comes from the server's own
 * progress record, so nothing is estimated.
 */
function processingStageLabel(progress) {
  if (!progress) return bilingual('Reading this file…', 'ফাইলটি পড়া হচ্ছে…');
  const pageText =
    progress.page > 0 && progress.pageCount > 0 ? ` ${progress.page}/${progress.pageCount}` : '';
  if (progress.stage === 'ocr')
    return bilingual(`Reading the scan with OCR${pageText}`, `OCR দিয়ে স্ক্যান পড়া হচ্ছে${pageText}`);
  if (progress.stage === 'indexing')
    return bilingual('Building the search index', 'সার্চ ইনডেক্স তৈরি হচ্ছে');
  return bilingual(`Reading the text${pageText}`, `লেখা পড়া হচ্ছে${pageText}`);
}

/** The stored error is a plain message; an older record may nest it. */
function materialErrorMessage(material) {
  const error = material.error;
  if (typeof error === 'string' && error.trim()) return error;
  if (error && typeof error.message === 'string' && error.message.trim()) return error.message;
  return null;
}

/** A one-line explanation of what a status means for the learner. */
function statusExplains(material, bn) {
  switch (material.status) {
    case 'ready':
      return bn
        ? `${formatNumber(material.passageCount)}টি অনুচ্ছেদ সূচিবদ্ধ ও খোঁজার উপযোগী।`
        : `${formatNumber(material.passageCount)} passage${pluralise(material.passageCount, '', 's')} indexed and searchable.`;
    case 'processing':
      return bn
        ? 'এখনো টেক্সট বের করা ও সূচিবদ্ধ করা হচ্ছে—নিজে থেকেই হালনাগাদ হবে।'
        : 'Still being extracted and indexed — this updates on its own.';
    case 'empty':
      return needsOcr(material)
        ? bn
          ? 'এই ফাইলে লেখার স্তর নেই, তাই এটি স্ক্যান করা ছবি। OCR (ছবি থেকে লেখা পড়া) যোগ না করা পর্যন্ত এর কিছুই খোঁজা যাবে না। ফাইলটি আপনার লাইব্রেরিতেই আছে।'
          : 'This file has no text layer, so it is a scanned image. Nothing in it can be searched until OCR (text recognition from images) is added. The file stays in your library.'
        : poorTextQuality(material)
          ? warningCodes(material).includes('legacy_bangla_text_layer')
            ? bn
              ? 'এই PDF-এর কিছু বাংলা পৃষ্ঠা পুরোনো font encoding-এ আছে। OCR বা পৃষ্ঠার লেখা ঠিক না করা পর্যন্ত সেগুলো AI উত্তরে ব্যবহার হবে না।'
              : 'Some Bengali pages use a legacy font encoding. They stay out of AI answers until OCR or page correction makes the text reliable.'
            : bn
              ? 'লেখার স্তরটি খুব ক্ষতিগ্রস্ত, তাই এটি নিরাপদে খোঁজার উপযোগী নয়। ফাইলটি আপনার লাইব্রেরিতেই আছে। ভালো মানের PDF আবার তৈরি করুন, অথবা OCR চালান।'
              : 'The text layer is too damaged to search safely. The file stays in your library. Re-read it with OCR or correct the affected page text.'
          : bn
            ? 'কোনো নির্বাচনযোগ্য লেখা পাওয়া যায়নি, তাই এখন এই ফাইল থেকে পড়ার মতো কিছু নেই।'
            : 'No selectable text was found, so there is nothing to study from this file yet.';
    case 'failed':
      return bn
        ? materialErrorMessage(material) ?? 'টেক্সট বের করা যায়নি। কারণ দেখার জন্য ফাইলটি রাখা হয়েছে।'
        : materialErrorMessage(material) ?? 'Text could not be extracted. The file is kept so you can see why.';
    default:
      return null;
  }
}

/** Jump to the Study summary page with this one document preselected. */
function warningCodes(material) {
  return (material.warnings ?? []).map((warning) =>
    typeof warning === 'string' ? warning : warning.code ?? '',
  );
}

/** One honest line about what OCR did, or why it did not run. */
function ocrSummary(material) {
  const ocr = material.ocr ?? {};
  const codes = warningCodes(material);
  const pages = ocr.pages ?? [];
  if (ocr.applied && pages.length > 0) {
    const pageLabel = bilingual(
      `page${pluralise(pages.length, '', 's')} ${pages.join(', ')}`,
      `পৃষ্ঠা ${pages.join(', ')}`,
    );
    return ocr.confidence != null
      ? bilingual(`Read ${pageLabel} · ${ocr.confidence}% confidence`, `${pageLabel} পড়া হয়েছে · ${ocr.confidence}% নিশ্চয়তা`)
      : bilingual(`Read ${pageLabel}`, `${pageLabel} পড়া হয়েছে`);
  }
  if ((ocr.failed ?? []).length > 0)
    return bilingual(
      `Tried, but found no text on page ${ocr.failed.join(', ')}`,
      `চেষ্টা হয়েছে, কিন্তু পৃষ্ঠা ${ocr.failed.join(', ')}-এ লেখা পাওয়া যায়নি`,
    );
  if (codes.includes('ocr_disabled'))
    return bilingual('Off — OCR is disabled on this server', 'বন্ধ — এই সার্ভারে OCR বন্ধ আছে');
  if (codes.includes('ocr_unavailable'))
    return bilingual('Unavailable — the OCR engine could not run', 'পাওয়া যাচ্ছে না — OCR ইঞ্জিন চলেনি');
  if (material.kind === 'image') return bilingual('Not run', 'চালানো হয়নি');
  return bilingual('Not needed — this file has a text layer', 'দরকার নেই — এই ফাইলে লেখার স্তর আছে');
}

function tableSummary(material) {
  const tables = material.tables ?? { count: 0, pages: [] };
  if (!tables.count) return bilingual('None detected', 'কিছু পাওয়া যায়নি');
  return bilingual(
    `${formatNumber(tables.count)} table${pluralise(tables.count, '', 's')} · page${pluralise(tables.pages?.length ?? 0, '', 's')} ${(tables.pages ?? []).join(', ')}`,
    `${formatNumber(tables.count)}টি টেবিল · পৃষ্ঠা ${(tables.pages ?? []).join(', ')}`,
  );
}

function imageSummary(material) {
  const images = material.images ?? { count: 0, pages: [] };
  if (!images.count) return bilingual('None detected', 'কিছু পাওয়া যায়নি');
  return bilingual(
    `${formatNumber(images.count)} image${pluralise(images.count, '', 's')} · page${pluralise(images.pages?.length ?? 0, '', 's')} ${(images.pages ?? []).join(', ')}`,
    `${formatNumber(images.count)}টি ছবি · পৃষ্ঠা ${(images.pages ?? []).join(', ')}`,
  );
}

/** Jump to the Study summary page with this one document preselected. */
function summariseOnly(material) {
  window.location.hash = `#/summary?ids=${material.id}`;
}

function MaterialRow({ material, onInspect, onDelete, onTogglePin, busy }) {
  const { language } = useApp();
  const bn = language === 'bn';
  const tone = STATUS_TONES[material.status] ?? 'neutral';
  const explain = statusExplains(material, bn);
  const ocr = needsOcr(material);
  const poor = poorTextQuality(material);
  // The failure reason is already shown as the status line, and the same text
  // is also stored as the first warning. Showing it twice reads like two
  // different problems.
  const errorText = materialErrorMessage(material);
  const rowWarnings = (material.warnings ?? []).filter((warning) => {
    const message = typeof warning === 'string' ? warning : warning.message;
    return Boolean(message) && message !== errorText;
  });
  const statusLabel = ocr
    ? bn
      ? 'OCR প্রয়োজন'
      : 'OCR needed'
    : poor
      ? bn
        ? 'লেখার গুণমান খারাপ'
        : 'Text quality poor'
      : bn
        ? STATUS_LABELS[material.status]?.bn ?? material.status
        : STATUS_LABELS[material.status]?.en ?? material.status;
  return (
    <li className={`material-row${material.pinned ? ' is-pinned' : ''}`}>
      <span className={`material-row__icon material-row__icon--${tone}`}>
        <Icon name="file" size={18} />
      </span>

      <div className="material-row__main">
        <div className="material-row__title-row">
          {material.pinned ? (
            <span className="material-row__pin-flag" title={bilingual('Pinned', 'পিন করা')} aria-label={bilingual('Pinned', 'পিন করা')}>
              <Icon name="pin" size={14} />
            </span>
          ) : null}
          <span className="material-row__name" title={material.name}>
            {material.name}
          </span>
          <Badge tone="neutral">{(material.ext ?? '').replace('.', '') || 'file'}</Badge>
          {material.language ? (
            <Badge tone={material.language === 'bn' ? 'warning' : 'neutral'}>
              {material.language === 'bn' ? 'বাংলা' : 'English'}
            </Badge>
          ) : null}
          <Badge tone={tone}>{statusLabel}</Badge>
          {material.ocr?.applied ? (
            <Badge tone="neutral" title={bn ? 'OCR দিয়ে পড়া হয়েছে' : 'Read with OCR'}>
              OCR
            </Badge>
          ) : null}
          {material.tables?.count ? (
            <Badge tone="neutral">
              {formatNumber(material.tables.count)} {bn ? 'টেবিল' : material.tables.count === 1 ? 'table' : 'tables'}
            </Badge>
          ) : null}
          {material.images?.count ? (
            <Badge tone="neutral">
              {formatNumber(material.images.count)} {bn ? 'ছবি' : material.images.count === 1 ? 'image' : 'images'}
            </Badge>
          ) : null}
        </div>
        <div className="material-row__meta">
          <span>{formatBytes(material.sizeBytes)}</span>
          <span>
            {formatNumber(material.pageCount)} {bn ? 'পৃষ্ঠা' : 'pages'}
          </span>
          <span>
            {formatNumber(material.passageCount)} {bn ? 'অংশ' : 'passages'}
          </span>
          <span>
            {formatNumber(material.charCount)} {bn ? 'অক্ষর' : 'characters'}
          </span>
          {material.status === 'processing' ? (
            <span>
              {processingStageLabel(material.progress)}
              {material.progress?.percent ? ` · ${material.progress.percent}%` : ''}
            </span>
          ) : null}
          {material.ocr?.applied ? (
            <span title={material.ocr.confidence != null ? bilingual(`${material.ocr.confidence}% OCR confidence`, `${material.ocr.confidence}% OCR নিশ্চয়তা`) : undefined}>
              OCR p{(material.ocr.pages ?? []).join(', ')}
              {material.ocr.confidence != null ? ` · ${material.ocr.confidence}%` : ''}
            </span>
          ) : null}
          {material.tables?.count ? (
            <span>{bn ? 'টেবিল' : 'tables'} p{(material.tables.pages ?? []).join(', ')}</span>
          ) : null}
          {material.images?.count ? (
            <span title={bn ? 'শুধু শনাক্ত করা হয়েছে, বিশ্লেষণ নয়' : 'Detected only, not analysed'}>
              {formatNumber(material.images.count)} {bn ? 'ছবি' : 'images'} p{(material.images.pages ?? []).join(', ')}
            </span>
          ) : null}
          <span title={formatDate(material.createdAt)}>
            {bilingual('added', 'যোগ করা হয়েছে')} {formatRelative(material.createdAt)}
          </span>
          {material.subject ? (
            <span>
              {bilingual('in', 'এ')} {material.subject}
            </span>
          ) : (
            <span>{bilingual('Unsorted', 'অসাজানো')}</span>
          )}
          {material.levelId ? <span className="chip chip--tiny">{levelName(material.levelId)}</span> : null}
        </div>
        {material.tags?.length ? (
          <ul className="material-row__tags">
            {material.tags.map((tag) => (
              <li key={tag} className="tag-chip">
                <Icon name="tag" size={11} /> {tag}
              </li>
            ))}
          </ul>
        ) : null}
        {explain ? (
          <p className={`material-row__status material-row__status--${tone}`}>{explain}</p>
        ) : null}
        {rowWarnings.length ? (
          <ul className="material-row__warnings">
            {rowWarnings.map((warning, i) => (
              <li key={i}>{typeof warning === 'string' ? warning : warning.message}</li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="material-row__actions">
        <Button
          variant="ghost"
          size="sm"
          icon="pin"
          onClick={() => onTogglePin(material)}
          disabled={busy}
          aria-pressed={material.pinned}
          title={
            material.pinned
              ? bilingual('Unpin this document', 'এই নথির পিন সরান')
              : bilingual('Pin this document to the top of your library', 'এই নথিটি লাইব্রেরির উপরে পিন করুন')
          }
        >
          {material.pinned ? bilingual('Unpin', 'পিন সরান') : bilingual('Pin', 'পিন করুন')}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          icon="lightbulb"
          onClick={() => summariseOnly(material)}
          disabled={busy || material.status !== 'ready'}
          title={
            material.status === 'ready'
              ? bilingual('Open a cited summary of this document', 'এই নথির উৎসসহ সারসংক্ষেপ খুলুন')
              : bilingual('Available once it is indexed', 'ইনডেক্স হলে পাওয়া যাবে')
          }
        >
          {bilingual('Summarise', 'সারসংক্ষেপ')}
        </Button>
        <Button variant="secondary" size="sm" icon="search" onClick={() => onInspect(material)} disabled={busy}>
          {bilingual('Inspect', 'দেখুন')}
        </Button>
        <Button
          variant="danger"
          size="sm"
          icon="trash"
          onClick={() => onDelete(material)}
          disabled={busy}
          aria-label={`Remove ${material.name}`}
        />
      </div>
    </li>
  );
}

function UploadPanel({ config, onUploaded }) {
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progressNote, setProgressNote] = useState('');
  // Byte progress and the server-side phase are shown separately: a large PDF
  // can finish uploading and then spend a long time being read and indexed.
  const [transfer, setTransfer] = useState(null);
  // Live read-and-index progress from the server. The upload response only
  // arrives when processing has finished, so the panel watches the library
  // record that was created before the read started.
  const [processingProgress, setProcessingProgress] = useState(null);
  // One entry per file, so a batch of ten uploads reports ten outcomes instead
  // of a single "done" that hides half of them.
  const [outcomes, setOutcomes] = useState([]);
  const inputRef = useRef(null);
  const { notify } = useApp();

  const limits = config?.limits;
  const allowed = limits?.allowedExtensions ?? ['.pdf', '.txt', '.md', '.markdown', '.docx', '.doc', '.rtf', '.odt'];
  // No guessed default. The server's number is the only number the panel may
  // show: a hard-coded fallback once advertised 20 MB on a server that could
  // take 50 MB, and could just as easily advertise more than the server allows.
  const maxBytes = Number(limits?.maxUploadBytes) > 0 ? limits.maxUploadBytes : null;
  const maxDocuments = limits?.maxDocuments ?? 50;
  const maxFiles = limits?.maxFilesPerUpload ?? 10;

  // Poll the library while an upload is in progress. Progress is advisory: a
  // failed poll never affects the upload itself.
  useEffect(() => {
    if (!busy) {
      setProcessingProgress(null);
      return undefined;
    }
    let alive = true;
    let timer = null;
    const poll = async () => {
      let latest = null;
      try {
        const data = await api.listMaterials();
        const rows = Array.isArray(data?.materials) ? data.materials : [];
        const running = rows.filter((row) => row.status === 'processing' && row.progress);
        latest = running.length > 0 ? running[running.length - 1].progress : null;
      } catch {
        latest = null;
      }
      if (!alive) return;
      setProcessingProgress(latest);
      timer = window.setTimeout(poll, 800);
    };
    poll();
    return () => {
      alive = false;
      if (timer) window.clearTimeout(timer);
    };
  }, [busy]);

  const uploadAll = useCallback(
    async (fileList, { existing = null } = {}) => {
      const files = Array.from(fileList ?? []);
      if (inputRef.current) inputRef.current.value = '';
      if (files.length === 0) return;

      // Client-side checks first: a file the server would refuse should not cost
      // a round trip, and the message is clearer at the point of choice.
      const accepted = [];
      const rejected = [];
      for (const file of files) {
        const extension = `.${String(file.name).split('.').pop()?.toLowerCase() ?? ''}`;
        if (accepted.length >= maxFiles) {
          rejected.push({
            tone: 'danger',
            title: bilingual(`Only ${maxFiles} files per drop`, `একবারে সর্বোচ্চ ${maxFiles}টি ফাইল`),
            body: bilingual(
              `“${file.name}” was left out. Drop it in the next batch.`,
              `“${file.name}” বাদ পড়েছে। পরের বার আবার দিন।`,
            ),
          });
        } else if (!allowed.includes(extension)) {
          rejected.push({
            tone: 'danger',
            title: bilingual(
              `“${file.name}” is not a supported file type`,
              `“${file.name}” সমর্থিত ফাইল ধরন নয়`,
            ),
            body: bilingual(`Allowed: ${allowed.join(', ')}.`, `চলে: ${allowed.join(', ')}।`),
          });
        } else if (maxBytes && file.size > maxBytes) {
          rejected.push({
            tone: 'danger',
            title: bilingual(`“${file.name}” is too large`, `“${file.name}” খুব বড়`),
            body: bilingual(
              `${formatBytes(file.size)} is above the ${formatBytes(maxBytes)} per-file limit.`,
              `${formatBytes(file.size)} প্রতিটি ফাইলের ${formatBytes(maxBytes)} সীমার বেশি।`,
            ),
          });
        } else {
          accepted.push(file);
        }
      }

      // A retry keeps the other results on screen; a fresh drop replaces them.
      const collected = [...(existing ?? []), ...rejected];
      setOutcomes(collected);
      if (accepted.length === 0) return;

      setBusy(true);
      let failures = 0;

      for (let index = 0; index < accepted.length; index += 1) {
        const file = accepted[index];
        const position =
          accepted.length > 1 ? bilingual(` (${index + 1} of ${accepted.length})`, ` (${index + 1}/${accepted.length})`) : '';
        const describe = (phase, percent) => {
          if (phase === 'uploading') {
            return bilingual(
              `Uploading “${file.name}” — ${percent}%${position}`,
              `“${file.name}” আপলোড হচ্ছে — ${percent}%${position}`,
            );
          }
          return bilingual(
            `Upload done. Reading and indexing “${file.name}”${position}…`,
            `আপলোড শেষ। “${file.name}” থেকে লেখা বের করে ইনডেক্স করা হচ্ছে${position}…`,
          );
        };
        setTransfer({ phase: 'uploading', percent: 0 });
        setProgressNote(describe('uploading', 0));
        try {
          const result = await api.uploadMaterial(file, {
            onProgress: ({ phase, percent }) => {
              setTransfer({ phase, percent });
              setProgressNote(describe(phase, percent));
            },
          });
          if (result?.__status === 422) {
            // Stored but not indexed: the record exists so the student can see
            // it and remove it, which is exactly what the server told us.
            collected.push({
              tone: 'warning',
              title: bilingual(
                `“${result.material.name}” was stored but not indexed`,
                `“${result.material.name}” রাখা হয়েছে কিন্তু ইনডেক্স হয়নি`,
              ),
              body:
                result.error?.message ??
                bilingual('No text could be extracted from this file.', 'এই ফাইল থেকে কোনো লেখা বের করা যায়নি।'),
              provenance: result.provenance,
              // The record was stored, so the read can be retried in place once
              // OCR is enabled or the file is replaced. No second upload needed.
              retryMaterial: result.material?.id ?? null,
              name: result.material?.name ?? file.name,
            });
          } else {
            const passages = result.material.passageCount ?? 0;
            const pages = result.material.pageCount ?? 0;
            const lang =
              result.material.language === 'bn' ? bilingual(' · detected as বাংলা', ' · ভাষা বাংলা') : '';
            collected.push({
              tone: 'success',
              title: bilingual(`“${result.material.name}” is indexed`, `“${result.material.name}” ইনডেক্স হয়েছে`),
              body: bilingual(
                `${formatNumber(passages)} passage${pluralise(passages, '', 's')} across ${formatNumber(pages)} page${pluralise(pages, '', 's')} ${passages === 1 ? 'is' : 'are'} now searchable.${lang}`,
                `${formatNumber(pages)} পৃষ্ঠার ${formatNumber(passages)}টি অংশ এখন খোঁজা যাবে।${lang}`,
              ),
              provenance: result.provenance,
            });
          }
        } catch (err) {
          failures += 1;
          collected.push({
            tone: 'danger',
            title: bilingual(`“${file.name}” could not be uploaded`, `“${file.name}” আপলোড করা যায়নি`),
            body: err.message,
            requestId: err.requestId,
            fields: err.fields,
            // Transport failures are worth retrying. The same file is kept so
            // the student does not have to find it on disk again.
            file,
          });
        }
        setOutcomes([...collected]);
      }

      setBusy(false);
      setProgressNote('');
      setTransfer(null);
      if (failures > 0) {
        notify(
          bilingual(
            `${failures} of ${accepted.length} file${pluralise(accepted.length, '', 's')} could not be added`,
            `${accepted.length}টির মধ্যে ${failures}টি ফাইল যোগ করা যায়নি`,
          ),
          'error',
        );
      } else if (accepted.length > 1) {
        notify(bilingual(`Uploaded ${accepted.length} files`, `${accepted.length}টি ফাইল আপলোড হয়েছে`), 'success');
      } else {
        notify(bilingual(`Uploaded ${accepted[0].name}`, `${accepted[0].name} আপলোড হয়েছে`), 'success');
      }
      onUploaded?.();
    },
    [allowed, maxBytes, maxFiles, notify, onUploaded, bilingual],
  );

  // Re-read a stored file that produced no text. This is the retry path for a
  // stored-but-not-indexed upload, so the student does not upload it again.
  const retryStored = useCallback(
    async (outcome) => {
      if (!outcome?.retryMaterial) return;
      setBusy(true);
      try {
        const result = await api.reprocessMaterial(outcome.retryMaterial);
        notify(
          result.ok
            ? bilingual(`“${outcome.name}” is indexed now`, `“${outcome.name}” এখন ইনডেক্স হয়েছে`)
            : result.material?.error ??
                bilingual('The file still has no readable text.', 'ফাইলটিতে এখনও পড়ার মতো লেখা নেই।'),
          result.ok ? 'success' : 'warning',
        );
        if (result.ok) setOutcomes((list) => list.filter((item) => item !== outcome));
        onUploaded?.();
      } catch (err) {
        notify(err.message, 'error');
      } finally {
        setBusy(false);
      }
    },
    [notify, onUploaded],
  );

  const onDrop = useCallback(
    (event) => {
      event.preventDefault();
      setDragging(false);
      uploadAll(event.dataTransfer?.files);
    },
    [uploadAll],
  );

  return (
    <Card
      title={bilingual('Add material', 'উপকরণ যোগ করুন')}
      subtitle={bilingual(
        maxBytes
          ? `${allowed.join(' · ')} — up to ${formatBytes(maxBytes)} each, ${maxFiles} files at a time, ${maxDocuments} documents per profile.`
          : `${allowed.join(' · ')} — ${maxFiles} files at a time, ${maxDocuments} documents per profile. The server checks the file size limit when you upload.`,
        maxBytes
          ? `${allowed.join(' · ')} — প্রতিটি সর্বোচ্চ ${formatBytes(maxBytes)}, একবারে ${maxFiles}টি ফাইল, প্রতি প্রোফাইলে ${maxDocuments}টি নথি।`
          : `${allowed.join(' · ')} — একবারে ${maxFiles}টি ফাইল, প্রতি প্রোফাইলে ${maxDocuments}টি নথি। ফাইলের আকারের সীমা সার্ভার আপলোডের সময় যাচাই করে।`,
      )}
    >
      {limits?.uploadLimitedByStorage ? (
        <p className="muted-xs">
          {bilingual(
            'The limit is lower than the configured maximum because this server’s file storage refuses a larger file. The same limit is enforced on upload.',
            'সার্ভারের ফাইল স্টোরেজ বড় ফাইল নেয় না, তাই সীমা কনফিগার করা সর্বোচ্চের চেয়ে কম। আপলোডের সময়ও একই সীমা প্রযোজ্য।',
          )}
        </p>
      ) : null}
      {limits?.uploadLimitedByMemory ? (
        <p className="muted-xs">
          {bilingual(
            'The limit is lower than the configured maximum because this server must hold the file in memory while it reads it. A larger file would risk a failed upload.',
            'সার্ভারে ফাইলটি মেমোরিতে রেখে পড়তে হয়, তাই সীমা কনফিগার করা সর্বোচ্চের চেয়ে কম। বড় ফাইল দিলে আপলোড ব্যর্থ হতে পারে।',
          )}
        </p>
      ) : null}
      <div
        className={`dropzone${dragging ? ' is-dragging' : ''}${busy ? ' is-busy' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <input
          ref={inputRef}
          id="material-file"
          className="dropzone__input"
          type="file"
          multiple
          accept={allowed.join(',')}
          onChange={(e) => uploadAll(e.target.files)}
          disabled={busy}
        />
        <span className="dropzone__icon">
          {busy ? <Spinner size={22} /> : <Icon name="upload" size={22} />}
        </span>
        <div className="dropzone__text">
          <label htmlFor="material-file" className="dropzone__cta">
            {busy ? bilingual('Indexing…', 'ইনডেক্স হচ্ছে…') : bilingual('Choose files', 'ফাইল বাছুন')}
          </label>
          <span className="dropzone__hint">
            {bilingual('or drop them here — several at once is fine', 'অথবা এখানে ছেড়ে দিন — একসাথে কয়েকটিও চলবে')}
          </span>
        </div>
        {progressNote ? (
          <div className="dropzone__note">
            <p>{progressNote}</p>
            {transfer?.phase === 'uploading' ? (
              <progress className="dropzone__progress" max="100" value={transfer.percent}>
                {transfer.percent}%
              </progress>
            ) : null}
            {transfer?.phase === 'processing' ? (
              <>
                <progress
                  className="dropzone__progress"
                  max="100"
                  value={processingProgress?.percent ?? 0}
                >
                  {processingProgress?.percent ?? 0}%
                </progress>
                <p className="muted-xs">{processingStageLabel(processingProgress)}</p>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      {outcomes.length > 0 ? (
        <div className="stack-sm">
          {outcomes.map((outcome, index) => (
            <Alert key={`${outcome.title}-${index}`} tone={outcome.tone} title={outcome.title}>
              <p>{outcome.body}</p>
              {outcome.provenance ? <p className="muted-xs">{outcome.provenance}</p> : null}
              {outcome.requestId ? (
                <p className="muted-xs">
                  {bilingual('Request id', 'রিকোয়েস্ট আইডি')}: {outcome.requestId}
                </p>
              ) : null}
              {outcome.file ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    uploadAll([outcome.file], { existing: outcomes.filter((item) => item !== outcome) })
                  }
                >
                  {bilingual(`Retry “${outcome.file.name}”`, `“${outcome.file.name}” আবার চেষ্টা করুন`)}
                </Button>
              ) : null}
              {outcome.retryMaterial ? (
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => retryStored(outcome)}>
                  {bilingual('Read this file again', 'এই ফাইল আবার পড়ুন')}
                </Button>
              ) : null}
            </Alert>
          ))}
        </div>
      ) : null}
    </Card>
  );
}

/**
 * Figures cut out of one document (Phase 6, Stage 0).
 *
 * Shows each figure's page, its extraction status, the crop itself, and the
 * stored vision description when the server produced one. A figure without a
 * description says so; nothing is invented in the browser.
 */
const FIGURE_STATUS = {
  pending: { en: 'Not described yet', bn: 'এখনও বর্ণনা করা হয়নি', tone: 'warning' },
  described: { en: 'Described', bn: 'বর্ণনা করা হয়েছে', tone: 'success' },
  failed: { en: 'Extraction failed', bn: 'বের করা যায়নি', tone: 'danger' },
  skipped: { en: 'Not stored', bn: 'সংরক্ষিত নয়', tone: 'neutral' },
};

function figureReason(figure, bn) {
  if (figure.reason === 'duplicate') return bn ? 'আগের ছবির পুনরাবৃত্তি' : 'same image as an earlier figure';
  if (figure.reason === 'no_storage') return bn ? 'এই সার্ভারে ছবি রাখার জায়গা নেই' : 'no image storage on this server';
  if (figure.reason === 'storage_error') return bn ? 'সংরক্ষণ ব্যর্থ' : 'storing the image failed';
  if (figure.reason === 'too_large') return bn ? 'অনেক বড়' : 'too large';
  if (figure.reason === 'too_small') return bn ? 'অনেক ছোট' : 'too small';
  return null;
}

function FigureGallery({ material }) {
  const { language } = useApp();
  const bn = language === 'bn';
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [activeId, setActiveId] = useState(null);
  const [imageUrl, setImageUrl] = useState(null);
  const [imageState, setImageState] = useState('idle');

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);
    setActiveId(null);
    api
      .getFigures(material.id)
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [material.id]);

  useEffect(() => {
    if (!activeId) return undefined;
    let cancelled = false;
    let created = null;
    setImageState('loading');
    setImageUrl(null);
    api
      .figureImage(material.id, activeId)
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        created = url;
        setImageUrl(url);
        setImageState('ready');
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.message);
          setImageState('error');
        }
      });
    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [activeId, material.id]);

  const count = data?.figureCount ?? material.figures?.count ?? 0;
  if (count === 0 && !error) return null;

  const figures = data?.figures ?? [];
  const active = figures.find((figure) => figure.id === activeId) ?? null;

  return (
    <div className="figure-gallery">
      <h3 className="subhead">{bilingual(`Figures (${count})`, `ছবি (${count})`)}</h3>
      {error ? <p className="muted-xs">{error}</p> : null}
      {data?.storage === 'none' ? (
        <p className="muted-xs">
          {bilingual(
            'This server has no durable image storage, so only the page numbers are listed.',
            'এই সার্ভারে ছবি রাখার স্থায়ী জায়গা নেই, তাই শুধু পৃষ্ঠা নম্বর দেখানো হচ্ছে।',
          )}
        </p>
      ) : null}
      <ul className="figure-list">
        {figures.map((figure) => {
          const status = FIGURE_STATUS[figure.status] ?? FIGURE_STATUS.pending;
          const reason = figureReason(figure, bn);
          return (
            <li key={figure.id} className="figure-list__item">
              <button
                type="button"
                className={`figure-list__button${figure.id === activeId ? ' is-active' : ''}`}
                onClick={() => setActiveId(figure.imageAvailable ? figure.id : null)}
                disabled={!figure.imageAvailable}
                aria-pressed={figure.id === activeId}
              >
                <span className="figure-list__label">
                  {bilingual(`Figure ${figure.figureNumber}`, `ছবি ${figure.figureNumber}`)}
                </span>
                <span className="figure-list__page">
                  {bilingual('page', 'পৃষ্ঠা')} {figure.pageNumber}
                </span>
                <Badge tone={status.tone}>{bn ? status.bn : status.en}</Badge>
                {reason ? <span className="figure-list__reason">{reason}</span> : null}
              </button>
            </li>
          );
        })}
      </ul>

      {active && imageUrl ? (
        <figure className="figure-viewer">
          <img className="figure-viewer__image" src={imageUrl} alt={bilingual(`Figure ${active.figureNumber} on page ${active.pageNumber}`, `পৃষ্ঠা ${active.pageNumber}-এর ${active.figureNumber} নম্বর ছবি`)} />
          <figcaption className="figure-viewer__caption">
            <span>
              {active.title ? `${active.title} · ` : ''}
              {bilingual(
                `Figure ${active.figureNumber} · ${material.name} · page ${active.pageNumber}`,
                `ছবি ${active.figureNumber} · ${material.name} · পৃষ্ঠা ${active.pageNumber}`,
              )}
            </span>
            {active.description ? <p className="figure-viewer__description">{active.description}</p> : null}
            {active.labels?.length ? (
              <p className="muted-xs">
                {bilingual('Visible labels: ', 'দৃশ্যমান লেবেল: ')}
                {active.labels.join(', ')}
              </p>
            ) : null}
            {active.relationships?.length ? (
              <ul className="ls-list ls-list--compact muted-xs">
                {active.relationships.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
            ) : null}
            {active.uncertain?.length ? (
              <p className="muted-xs">
                {bilingual('Unclear in the image: ', 'ছবিতে অস্পষ্ট: ')}
                {active.uncertain.join('; ')}
              </p>
            ) : null}
            <span className="muted-xs">
              {active.description
                ? bilingual(
                    `Described by ${active.provider ?? 'a vision model'}. This description is also searchable by the AI Teacher and cites page ${active.pageNumber}.`,
                    `${active.provider ?? 'একটি vision model'} বর্ণনা করেছে। এই বর্ণনাটি AI শিক্ষকও খুঁজে পায় এবং পৃষ্ঠা ${active.pageNumber} উদ্ধৃত করে।`,
                  )
                : active.visionError
                  ? bilingual(
                      'This figure could not be described. The original image and its page are still shown; nothing was guessed.',
                      'এই ছবিটি বর্ণনা করা যায়নি। মূল ছবি ও পৃষ্ঠা দেখানো হচ্ছে; কিছু অনুমান করা হয়নি।',
                    )
                  : bilingual(
                      'This figure has not been described on this server. The original image and its page are still shown.',
                      'এই সার্ভারে ছবিটি বর্ণনা করা হয়নি। মূল ছবি ও পৃষ্ঠা দেখানো হচ্ছে।',
                    )}
            </span>
          </figcaption>
        </figure>
      ) : imageState === 'loading' ? (
        <p className="muted-xs">{bilingual('Loading the figure…', 'ছবি লোড হচ্ছে…')}</p>
      ) : null}
    </div>
  );
}

/**
 * One page of extracted text, editable.
 *
 * A scan's text can read well and still be wrong, so the student can compare it
 * with the original page and type the correct words. Saving re-indexes that
 * page only; the original extracted text stays available under "Show original".
 */
function PageTextEditor({ entry, materialId, onSaved }) {
  const { notify, language } = useApp();
  const bn = language === 'bn';
  const [text, setText] = useState(entry.text ?? '');
  const [saving, setSaving] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const dirty = text !== (entry.text ?? '');

  const save = async () => {
    setSaving(true);
    try {
      const result = await api.savePageText(materialId, entry.pageNumber, text);
      notify(
        bilingual(
          `Page ${entry.pageNumber} was saved and indexed again. New summaries and answers use this text.`,
          `পৃষ্ঠা ${entry.pageNumber} সংরক্ষণ করে আবার ইনডেক্স করা হয়েছে। নতুন সারসংক্ষেপ ও উত্তর এই লেখা ব্যবহার করবে।`,
        ),
        'success',
      );
      onSaved?.(result);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <details className={`page-review${entry.lowConfidence ? ' page-review--low' : ''}`}>
      <summary>
        {bilingual('Page', 'পৃষ্ঠা')} {entry.pageNumber}
        {entry.sources?.includes('ocr') ? ` · OCR${entry.confidence !== null ? ` ${entry.confidence}%` : ''}` : ''}
        {entry.sources?.includes('quarantined') ? bilingual(' · needs correction', ' · লেখা ঠিক করতে হবে') : ''}
        {entry.corrected ? bilingual(' · corrected by you', ' · আপনি ঠিক করেছেন') : ''}
        {entry.lowConfidence ? bilingual(' · check this page', ' · এই পৃষ্ঠা দেখুন') : ''}
      </summary>
      <label className="sr-only" htmlFor={`page-text-${entry.pageNumber}`}>
        {bilingual(`Text of page ${entry.pageNumber}`, `পৃষ্ঠা ${entry.pageNumber}-এর লেখা`)}
      </label>
      <textarea
        id={`page-text-${entry.pageNumber}`}
        className="ls-input page-review__edit"
        rows={8}
        value={text}
        onChange={(e) => setText(e.target.value)}
        disabled={saving}
      />
      <div className="row-actions">
        <Button size="sm" variant="primary" onClick={save} loading={saving} disabled={!dirty}>
          {bilingual('Save and index again', 'সংরক্ষণ ও আবার ইনডেক্স')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setText(entry.text ?? '')} disabled={!dirty || saving}>
          {bilingual('Undo edits', 'পরিবর্তন বাতিল')}
        </Button>
        {entry.originalText ? (
          <Button size="sm" variant="ghost" icon="search" onClick={() => setShowOriginal((open) => !open)}>
            {showOriginal
              ? bilingual('Hide original text', 'আসল লেখা লুকান')
              : bilingual('Show original text', 'আসল লেখা দেখুন')}
          </Button>
        ) : null}
      </div>
      {showOriginal && entry.originalText ? (
        <pre className="page-review__original">{entry.originalText}</pre>
      ) : null}
    </details>
  );
}

function MaterialInspector({ material, onClose, onDeleted, onOrganised, subjects, levels, busy }) {
  const [detail, setDetail] = useState(null);
  const [passages, setPassages] = useState(null);
  const [review, setReview] = useState(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewError, setReviewError] = useState(null);
  const [page, setPage] = useState(1);
  const [state, setState] = useState('loading');
  const [error, setError] = useState(null);
  const [subjectDraft, setSubjectDraft] = useState(material.subject ?? '');
  const [tagDraft, setTagDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [reprocessing, setReprocessing] = useState(false);
  const limit = 5;
  const { notify, language, refreshMaterials } = useApp();
  const bn = language === 'bn';

  const loadPassages = useCallback(
    async (nextPage, signal) => {
      try {
        const data = await api.getPassages(material.id, { page: nextPage, limit });
        if (signal?.aborted) return;
        setPassages(data);
      } catch (err) {
        if (signal?.aborted || err?.name === 'AbortError') return;
        setError(err);
      }
    },
    [material.id],
  );

  useEffect(() => {
    const controller = new AbortController();
    setState('loading');
    setPage(1);
    api
      .getMaterial(material.id)
      .then((data) => {
        if (controller.signal.aborted) return;
        setDetail(data);
        setState('ready');
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err);
        setState('error');
      });
    return () => controller.abort();
  }, [material.id]);

  useEffect(() => {
    const controller = new AbortController();
    loadPassages(page, controller.signal);
    return () => controller.abort();
  }, [page, loadPassages]);

  // The review panel loads only when opened: a long PDF has many pages and the
  // text is only needed when the student wants to check it.
  useEffect(() => {
    if (!reviewOpen || review) return undefined;
    const controller = new AbortController();
    setReviewError(null);
    api
      .getMaterialPages(material.id)
      .then((data) => {
        if (!controller.signal.aborted) setReview(data);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setReviewError(err);
      });
    return () => controller.abort();
  }, [reviewOpen, review, material.id]);

  // A saved page changed the index, so the page list and the material counts
  // are read again instead of being patched by hand.
  const refreshAfterCorrection = useCallback(async () => {
    try {
      const [pages, detail] = await Promise.all([
        api.getMaterialPages(material.id),
        api.getMaterial(material.id),
      ]);
      setReview(pages);
      setDetail(detail);
      loadPassages(page);
    } catch (err) {
      notify(err.message, 'error');
    }
  }, [material.id, page, loadPassages, notify]);

  const reprocess = useCallback(async () => {
    setReprocessing(true);
    try {
      const result = await api.reprocessMaterial(material.id);
      const [freshDetail, freshReview, freshPassages] = await Promise.all([
        api.getMaterial(material.id),
        api.getMaterialPages(material.id),
        api.getPassages(material.id, { page: 1, limit }),
      ]);
      setDetail(freshDetail);
      setReview(freshReview);
      setReviewError(null);
      setReviewOpen(true);
      setPage(1);
      setPassages(freshPassages);
      await refreshMaterials?.();
      notify(result.provenance, result.ok ? 'success' : 'warning');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setReprocessing(false);
    }
  }, [material.id, notify, refreshMaterials, limit]);

  const save = useCallback(
    async (patch) => {
      setSaving(true);
      try {
        const result = await api.organiseMaterial(material.id, patch);
        onOrganised?.(result.material);
      } catch (err) {
        notify(err.message, 'error');
      } finally {
        setSaving(false);
      }
    },
    [material.id, notify, onOrganised],
  );

  const addTag = useCallback(() => {
    const tag = tagDraft.trim();
    if (!tag) return;
    const tags = [...(material.tags ?? []), tag];
    setTagDraft('');
    save({ tags });
  }, [material.tags, save, tagDraft]);

  const removeTag = useCallback(
    (tag) => {
      save({ tags: (material.tags ?? []).filter((t) => t !== tag) });
    },
    [material.tags, save],
  );

  return (
    <Card
      title={material.name}
      subtitle={`${formatBytes(material.sizeBytes)} · sha256 ${String(material.sha256 ?? '').slice(0, 12)}…`}
      actions={
        <div className="row-actions">
          <Button
            variant="danger"
            size="sm"
            icon="trash"
            onClick={async () => {
              await onDeleted(material);
            }}
          >
            Remove
          </Button>
          <Button variant="ghost" size="sm" icon="close" onClick={onClose}>
            {bilingual('Close', 'বন্ধ')}
          </Button>
        </div>
      }
    >
      {state === 'loading' ? (
        <LoadingPanel label={bilingual('Reading the indexed outline', 'ইনডেক্স করা রূপরেখা পড়া হচ্ছে')} rows={2} />
      ) : state === 'error' ? (
        <ErrorPanel error={error} title={bilingual('Could not inspect this material', 'এই উপকরণ দেখা যায়নি')} />
      ) : (
        <>
          <div className="kv-grid">
            <div className="kv">
              <span className="kv__k">{bilingual('Status', 'অবস্থা')}</span>
              <span className="kv__v">
                <Badge tone={STATUS_TONES[detail.material.status] ?? 'neutral'}>
                  {bn
                    ? STATUS_LABELS[detail.material.status]?.bn ?? detail.material.status
                    : STATUS_LABELS[detail.material.status]?.en ?? detail.material.status}
                </Badge>
              </span>
            </div>
            <div className="kv">
              <span className="kv__k">{bilingual('Pages', 'পৃষ্ঠা')}</span>
              <span className="kv__v">{formatNumber(detail.material.pageCount)}</span>
            </div>
            <div className="kv">
              <span className="kv__k">{bilingual('Passages', 'অংশ')}</span>
              <span className="kv__v">{formatNumber(detail.passageCount)}</span>
            </div>
            <div className="kv">
              <span className="kv__k">{bilingual('Added', 'যোগ করা হয়েছে')}</span>
              <span className="kv__v">{formatDate(detail.material.createdAt)}</span>
            </div>
            <div className="kv">
              <span className="kv__k">{bilingual('Type', 'ধরন')}</span>
              <span className="kv__v">
                {(detail.material.ext ?? '').replace('.', '') || 'file'} · {formatBytes(detail.material.sizeBytes)}
              </span>
            </div>
            <div className="kv">
              <span className="kv__k">{bilingual('Detected language', 'শনাক্ত ভাষা')}</span>
              <span className="kv__v">
                {detail.material.language === 'bn' ? 'বাংলা' : detail.material.language === 'en' ? 'English' : '—'}
              </span>
            </div>
          </div>

          {/* What document intelligence actually did with this file. Counts and
              pages only: no image description is generated or shown. */}
          <h3 className="subhead">{bilingual('Document intelligence', 'নথির তথ্য')}</h3>
          <dl className="source-facts">
            <div className="source-facts__row">
              <dt>{bilingual('OCR', 'OCR')}</dt>
              <dd>{ocrSummary(detail.material)}</dd>
            </div>
            <div className="source-facts__row">
              <dt>{bilingual('Tables', 'টেবিল')}</dt>
              <dd>{tableSummary(detail.material)}</dd>
            </div>
            <div className="source-facts__row">
              <dt>{bilingual('Images', 'ছবি')}</dt>
              <dd>{imageSummary(detail.material)}</dd>
            </div>
          </dl>
          {detail.material.images?.count ? (
            <p className="muted-xs">
              {detail.material.figures?.described
                ? bilingual(
                    `${detail.material.figures.described} figure(s) were described from the visible image. Each description is searchable and cites its page; unreadable labels are left out.`,
                    `${detail.material.figures.described}টি ছবি দৃশ্যমান অংশ থেকে বর্ণনা করা হয়েছে। প্রতিটি বর্ণনা খোঁজা যায় এবং পৃষ্ঠা উদ্ধৃত করে; পড়া যায়নি এমন লেবেল বাদ দেওয়া হয়েছে।`,
                  )
                : bilingual(
                    'Images are detected and cited by page. On this server no figure description was produced, so open the cited page to see the picture.',
                    'ছবি শনাক্ত করা হয় ও পৃষ্ঠা ধরে উদ্ধৃত হয়। এই সার্ভারে ছবির বর্ণনা তৈরি হয়নি, তাই ছবি দেখতে উদ্ধৃত পৃষ্ঠাটি খুলুন।',
                  )}
            </p>
          ) : null}

          {/* Source details: how to identify this exact file elsewhere. */}
          <FigureGallery material={detail.material} />

          {/* Source details: how to identify this exact file elsewhere. */}
          <h3 className="subhead">{bilingual('Source details', 'উৎসের তথ্য')}</h3>
          <dl className="source-facts">
            <div className="source-facts__row">
              <dt>{bilingual('File name', 'ফাইলের নাম')}</dt>
              <dd>{detail.material.name}</dd>
            </div>
            <div className="source-facts__row">
              <dt>SHA-256</dt>
              <dd className="source-facts__hash">{detail.material.sha256}</dd>
            </div>
            <div className="source-facts__row">
              <dt>{bilingual('Origin', 'উৎপত্তি')}</dt>
              <dd>
                {detail.material.source === 'upload'
                  ? bilingual('Uploaded from this device', 'এই ডিভাইস থেকে আপলোড করা')
                  : detail.material.source}
              </dd>
            </div>
            <div className="source-facts__row">
              <dt>{bilingual('Uploaded', 'আপলোড')}</dt>
              <dd>{formatDate(detail.material.createdAt)}</dd>
            </div>
          </dl>
          <p className="muted-xs">
            {bilingual(
              'Every citation the AI Teacher and quiz generator produce points back to this file, its page numbers and its passages. Labelling a document never changes its text or its citations.',
              'এআই শিক্ষক ও কুইজ যে প্রতিটি উদ্ধৃতি দেয় তা এই ফাইল, তার পৃষ্ঠা ও অংশে ফিরে যায়। নথিতে লেবেল দিলে তার লেখা বা উদ্ধৃতি বদলায় না।',
            )}
          </p>

          {/* Organisation: subject, tags, pin. All learner-set. */}
          <h3 className="subhead">{bilingual('Organisation', 'সাজানো')}</h3>
          <div className="organise">
            <Field
              label={bilingual('Class tag (optional)', 'শ্রেণি ট্যাগ (ঐচ্ছিক)')}
              hint={bilingual(
                'A tag only. The document stays usable at any class, and untagged documents stay visible.',
                'এটি শুধু একটি ট্যাগ। যেকোনো শ্রেণিতেই নথিটি ব্যবহারযোগ্য থাকবে, আর ট্যাগ ছাড়া নথিও দেখা যাবে।',
              )}
            >
              {({ id, ...aria }) => (
                <select
                  id={id}
                  className="ls-input"
                  value={material.levelId ?? ''}
                  onChange={(e) => save({ levelId: e.target.value || null })}
                  disabled={saving || busy}
                  {...aria}
                >
                  <option value="">{bilingual('No class tag', 'শ্রেণি ট্যাগ নেই')}</option>
                  {levels.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field
              label={bilingual('Subject', 'বিষয়')}
              hint={bilingual(
                'Group documents by course or topic. Leave empty to keep it in Unsorted.',
                'কোর্স বা বিষয় অনুযায়ী নথি সাজান। ফাঁকা রাখলে এটি অসাজানো থাকবে।',
              )}
            >
              {({ id, ...aria }) => (
                <div className="organise__row">
                  <input
                    id={id}
                    className="ls-input"
                    type="text"
                    list="subject-suggestions"
                    maxLength={60}
                    value={subjectDraft}
                    placeholder={bilingual('e.g. Physics, DBMS, Higher Math', 'যেমন: পদার্থবিজ্ঞান, DBMS, উচ্চতর গণিত')}
                    onChange={(e) => setSubjectDraft(e.target.value)}
                    disabled={saving || busy}
                    {...aria}
                  />
                  <Button
                    variant="secondary"
                    onClick={() => save({ subject: subjectDraft.trim() || null })}
                    loading={saving}
                    disabled={busy || subjectDraft.trim() === (material.subject ?? '')}
                  >
                    {bilingual('Save', 'সংরক্ষণ')}
                  </Button>
                </div>
              )}
            </Field>
            <datalist id="subject-suggestions">
              {subjects.map((subject) => (
                <option key={subject} value={subject} />
              ))}
            </datalist>

            <div className="organise__field">
              <span className="ls-field__label">{bilingual('Tags', 'ট্যাগ')}</span>
              {material.tags?.length ? (
                <ul className="chip-list organise__tags">
                  {material.tags.map((tag) => (
                    <li key={tag} className="chip">
                      <Icon name="tag" size={12} /> {tag}
                      <button
                        type="button"
                        className="chip__remove"
                        aria-label={bilingual(`Remove tag ${tag}`, `${tag} ট্যাগ সরান`)}
                        onClick={() => removeTag(tag)}
                        disabled={saving || busy}
                      >
                        <Icon name="close" size={11} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted-xs">{bilingual('No tags yet.', 'এখনও কোনো ট্যাগ নেই।')}</p>
              )}
              <div className="organise__row organise__row--tags">
                <input
                  className="ls-input"
                  type="text"
                  maxLength={32}
                  value={tagDraft}
                  placeholder={bilingual('e.g. exam, revision, unit-1', 'যেমন: পরীক্ষা, পুনরালোচনা, ইউনিট-১')}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addTag();
                    }
                  }}
                  disabled={saving || busy}
                  aria-label={bilingual('New tag', 'নতুন ট্যাগ')}
                />
                <Button variant="secondary" icon="plus" onClick={addTag} loading={saving} disabled={busy || !tagDraft.trim()}>
                  {bilingual('Add tag', 'ট্যাগ যোগ')}
                </Button>
              </div>
              <p className="ls-field__hint">
                {bilingual('Up to 12 tags. Press Enter to add.', 'সর্বোচ্চ ১২টি ট্যাগ। যোগ করতে Enter চাপুন।')}
              </p>
            </div>

            <div className="organise__field">
              <Button
                variant={material.pinned ? 'primary' : 'secondary'}
                icon="pin"
                onClick={() => save({ pinned: !material.pinned })}
                loading={saving}
                disabled={busy}
                aria-pressed={material.pinned}
              >
                {material.pinned ? bilingual('Pinned to top', 'উপরে পিন করা') : bilingual('Pin to top', 'উপরে পিন করুন')}
              </Button>
              <p className="ls-field__hint">
                {bilingual('Pinned documents stay at the top of your library.', 'পিন করা নথি আপনার লাইব্রেরির উপরে থাকে।')}
              </p>
            </div>
          </div>

          <h3 className="subhead">{bilingual('Outline', 'রূপরেখা')}</h3>
          {detail.outline?.length ? (
            <ul className="outline-list">
              {detail.outline.map((entry) => (
                <li key={entry.passageId}>
                  <span className="outline-list__page">
                    {bilingual('p.', 'পৃ.')} {entry.pageNumber}
                  </span>
                  <span className="outline-list__heading">
                    {entry.heading || bilingual('(no heading)', '(কোনো শিরোনাম নেই)')}
                  </span>
                  <span className="outline-list__chars">
                    {formatNumber(entry.charCount)} {bilingual('chars', 'অক্ষর')}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">
              {bilingual('No passages were indexed from this file.', 'এই ফাইল থেকে কোনো অংশ ইনডেক্স হয়নি।')}
            </p>
          )}

          <h3 className="subhead">{bilingual('Extracted text review', 'বের করা লেখা যাচাই')}</h3>
          <p className="muted-xs">
            {bilingual(
              'Check the text the app will use for answers and summaries. A scan can produce text that looks correct and is still wrong.',
              'অ্যাপ উত্তর ও সারসংক্ষেপে যে লেখা ব্যবহার করবে তা যাচাই করুন। স্ক্যান করা পৃষ্ঠার লেখা দেখতে ঠিক মনে হলেও ভুল হতে পারে।',
            )}
          </p>
          <Button variant="secondary" size="sm" icon="search" onClick={() => setReviewOpen((open) => !open)}>
            {reviewOpen
              ? bilingual('Hide extracted text', 'বের করা লেখা লুকান')
              : bilingual('Review extracted text', 'বের করা লেখা দেখুন')}
          </Button>
          {material.ext === '.pdf' ? (
            <div className="stack-xs">
              <p className="muted-xs">
                {bilingual(
                  'If Bengali text looks garbled, re-read the stored PDF. The app will OCR legacy font pages and keep any page it cannot read reliably out of AI answers.',
                  'বাংলা লেখা ভুল দেখালে সংরক্ষিত PDF আবার পড়ুন। পুরোনো font-এর পৃষ্ঠায় OCR চলবে; নির্ভরযোগ্যভাবে পড়া না গেলে সেই পৃষ্ঠা AI উত্তর থেকে বাদ থাকবে।',
                )}
              </p>
              <Button variant="secondary" size="sm" icon="refresh" loading={reprocessing} disabled={reprocessing || busy} onClick={reprocess}>
                {material.status !== 'ready'
                  ? bilingual('Read this file again', 'এই ফাইল আবার পড়ুন')
                  : bilingual('Re-read PDF with OCR', 'OCR দিয়ে PDF আবার পড়ুন')}
              </Button>
            </div>
          ) : null}
          {reviewOpen ? (
            reviewError ? (
              <ErrorPanel error={reviewError} title={bilingual('Could not read the extracted pages', 'বের করা পৃষ্ঠা পড়া যায়নি')} />
            ) : !review ? (
              <p className="muted-xs">{bilingual('Reading the pages…', 'পৃষ্ঠাগুলো পড়া হচ্ছে…')}</p>
            ) : (
              <div className="stack-sm">
                {review.reviewRecommended ? (
                  <Alert tone="warning" title={bilingual('Review these pages first', 'আগে এই পৃষ্ঠাগুলো দেখুন')}>
                    <p>
                      {review.quarantinedPages?.length
                        ? bilingual(
                            `Page(s) ${review.quarantinedPages.join(', ')} have unreliable text and are excluded from AI answers. Compare the editable text below with the original PDF, then save corrected pages to index them.`,
                            `পৃষ্ঠা ${review.quarantinedPages.join(', ')}-এর লেখা নির্ভরযোগ্য নয়, তাই AI উত্তর এগুলো ব্যবহার করছে না। নিচের লেখা মূল PDF-এর সঙ্গে মিলিয়ে ঠিক করে সংরক্ষণ করলে আবার ইনডেক্স হবে।`,
                          )
                        : bilingual(
                            `OCR confidence is low on page(s) ${review.lowConfidencePages.join(', ')}. Compare the text below with the original page before trusting a summary or answer built from it.`,
                            `পৃষ্ঠা ${review.lowConfidencePages.join(', ')}-এ OCR-এর নির্ভরযোগ্যতা কম। সারসংক্ষেপ বা উত্তর বিশ্বাস করার আগে নিচের লেখা মূল পৃষ্ঠার সঙ্গে মিলিয়ে দেখুন।`,
                          )}
                    </p>
                  </Alert>
                ) : null}
                {review.pages.map((entry) => (
                  <PageTextEditor
                    key={`${entry.pageNumber}-${entry.correctedAt ?? 'original'}`}
                    entry={entry}
                    materialId={material.id}
                    onSaved={refreshAfterCorrection}
                  />
                ))}
              </div>
            )
          ) : null}

          <h3 className="subhead">
            {bilingual('Passages', 'অংশ')}{' '}
            {passages
              ? bilingual(`(${formatNumber(passages.totalPassages)} total)`, `(মোট ${formatNumber(passages.totalPassages)}টি)`)
              : ''}
          </h3>
          {passages?.passages?.length ? (
            <>
              <ul className="passage-list">
                {passages.passages.map((passage) => (
                  <li key={passage.passageId} className="passage">
                    <div className="passage__head">
                      <span className="passage__page">
                        {bilingual('page', 'পৃষ্ঠা')} {passage.pageNumber}
                      </span>
                      <span className="passage__heading">
                        {passage.heading || bilingual('untitled section', 'শিরোনামহীন অংশ')}
                      </span>
                    </div>
                    <p className="passage__text">{truncate(passage.text, 520)}</p>
                  </li>
                ))}
              </ul>
              <div className="pager">
                <Button variant="secondary" size="sm" icon="chevronLeft" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  {bilingual('Previous', 'আগের')}
                </Button>
                <span className="pager__label">
                  {bilingual('Page', 'পৃষ্ঠা')} {page} ·{' '}
                  {passages.hasMore ? bilingual('more available', 'আরও আছে') : bilingual('end of document', 'নথির শেষ')}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  iconRight="chevronRight"
                  disabled={!passages.hasMore}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {bilingual('Next', 'পরের')}
                </Button>
              </div>
            </>
          ) : (
            <p className="muted">No passages were indexed from this file.</p>
          )}
        </>
      )}
    </Card>
  );
}

function SearchPanel({ materials }) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('all');
  const [result, setResult] = useState(null);
  const [state, setState] = useState('idle');
  const [error, setError] = useState(null);

  const run = useCallback(
    async (event) => {
      event?.preventDefault();
      if (!query.trim()) return;
      setState('loading');
      setError(null);
      try {
        const data = await api.searchMaterials({
          q: query.trim(),
          materialIds: scope === 'all' ? undefined : scope,
        });
        setResult(data);
        setState('ready');
      } catch (err) {
        setError(err);
        setState('error');
      }
    },
    [query, scope],
  );

  return (
    <Card
      title={bilingual('Search inside your material', 'আপনার উপকরণের ভেতরে খুঁজুন')}
      subtitle={bilingual(
        'Uses the same BM25 index the AI Teacher retrieves from.',
        'এআই শিক্ষক যে একই BM25 ইনডেক্স ব্যবহার করে, সেটাই ব্যবহার হয়।',
      )}
    >
      <form className="search-form" onSubmit={run}>
        <Field label={bilingual('Search terms', 'খোঁজার শব্দ')}>
          {({ id, ...aria }) => (
            <input
              id={id}
              className="ls-input"
              type="search"
              value={query}
              placeholder={bilingual(
                "e.g. photosynthesis, gradient descent, Ohm's law",
                'যেমন: সালোকসংশ্লেষণ, গ্রেডিয়েন্ট ডিসেন্ট, ওহমের সূত্র',
              )}
              onChange={(e) => setQuery(e.target.value)}
              {...aria}
            />
          )}
        </Field>
        <Field label={bilingual('Scope', 'পরিধি')}>
          {({ id }) => (
            <select id={id} className="ls-input" value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value="all">{bilingual('All ready material', 'সব প্রস্তুত উপকরণ')}</option>
              {materials
                .filter((m) => m.status === 'ready')
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
          )}
        </Field>
        <Button type="submit" icon="search" loading={state === 'loading'}>
          {bilingual('Search', 'খুঁজুন')}
        </Button>
      </form>

      {state === 'error' ? <ErrorPanel error={error} title={bilingual('Search failed', 'খোঁজা যায়নি')} /> : null}

      {state === 'ready' && result ? (
        result.results?.length ? (
          <div className="stack-sm">
            <p className="muted-xs">
              {bilingual(
                `${result.resultCount} passage${pluralise(result.resultCount, '', 's')} matched${result.supported ? '' : ' below the confidence threshold'} · searched ${result.documentsSearched} indexed passage${pluralise(result.documentsSearched, '', 's')}${result.queryTerms?.length ? ` · terms: ${result.queryTerms.slice(0, 8).join(', ')}` : ''}`,
                `${result.resultCount}টি অংশ মিলেছে · ${result.documentsSearched}টি ইনডেক্স করা অংশ খোঁজা হয়েছে${result.queryTerms?.length ? ` · শব্দ: ${result.queryTerms.slice(0, 8).join(', ')}` : ''}`,
              )}
            </p>
            <ul className="search-results">
              {result.results.map((hit) => (
                <li key={hit.passageId} className="search-hit">
                  <div className="search-hit__head">
                    <span className="search-hit__doc">{hit.documentName}</span>
                    <span className="search-hit__page">
                      {bilingual('p.', 'পৃ.')} {hit.pageNumber}
                    </span>
                    <Badge tone="neutral">
                      {bilingual('score', 'স্কোর')} {hit.score}
                    </Badge>
                  </div>
                  {hit.heading ? <p className="search-hit__heading">{hit.heading}</p> : null}
                  <p className="search-hit__snippet">{hit.snippet}</p>
                  {hit.matchedTerms?.length ? (
                    <p className="search-hit__terms">
                      {bilingual('matched:', 'মিলেছে:')}{' '}
                      {hit.matchedTerms.slice(0, 10).map((term) => (
                        <span key={term} className="term-chip">
                          {term}
                        </span>
                      ))}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <Alert tone="warning" title={bilingual('No passage matched', 'কোনো অংশ মেলেনি')}>
            <p>
              {bilingual(
                'Your indexed material does not contain those terms above the confidence threshold.',
                'আপনার ইনডেক্স করা উপকরণে নিশ্চয়তার সীমার উপরে ওই শব্দগুলো নেই।',
              )}
              {result.queryTerms?.length
                ? bilingual(` Searched for: ${result.queryTerms.slice(0, 8).join(', ')}.`, ` খোঁজা হয়েছে: ${result.queryTerms.slice(0, 8).join(', ')}।`)
                : ''}
            </p>
          </Alert>
        )
      ) : null}
    </Card>
  );
}

const SORTS = [
  { id: 'newest', label: 'Newest first', bnLabel: 'নতুন আগে' },
  { id: 'oldest', label: 'Oldest first', bnLabel: 'পুরোনো আগে' },
  { id: 'name', label: 'Name (A–Z)', bnLabel: 'নাম (অ–হ)' },
  { id: 'largest', label: 'Largest first', bnLabel: 'বড় আগে' },
];

const LEVEL_NAMES = { hsc: 'HSC', university: 'University' };

/** A readable class name from a stable catalogue id. */
function levelName(id) {
  if (!id) return '';
  const match = /^class-(\d{1,2})$/.exec(id);
  return match ? `Class ${match[1]}` : LEVEL_NAMES[id] ?? id;
}

const STATUS_FILTERS = [
  { id: 'all', label: 'Any status', bnLabel: 'যেকোনো অবস্থা' },
  { id: 'ready', label: 'Ready to study', bnLabel: 'পড়ার জন্য প্রস্তুত' },
  { id: 'processing', label: 'Indexing', bnLabel: 'ইনডেক্স হচ্ছে' },
  { id: 'failed', label: 'Failed', bnLabel: 'ব্যর্থ' },
  { id: 'empty', label: 'Nothing to study', bnLabel: 'পড়ার মতো কিছু নেই' },
];

/** Pin first, then apply the chosen sort order. */
function sortMaterials(list, sort) {
  const bySort = {
    newest: (a, b) => (a.createdAt < b.createdAt ? 1 : -1),
    oldest: (a, b) => (a.createdAt > b.createdAt ? 1 : -1),
    name: (a, b) => a.name.localeCompare(b.name),
    largest: (a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0),
  };
  const compare = bySort[sort] ?? bySort.newest;
  return [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return compare(a, b);
  });
}

function LibraryToolbar({
  materials,
  subjects,
  tags,
  levels,
  level,
  setLevel,
  query,
  setQuery,
  subject,
  setSubject,
  tag,
  setTag,
  type,
  setType,
  status,
  setStatus,
  sort,
  setSort,
}) {
  const kinds = useMemo(() => {
    const set = new Set(materials.map((m) => (m.ext ?? '').replace('.', '')).filter(Boolean));
    return [...set].sort();
  }, [materials]);

  const dirty = query || subject !== 'all' || tag !== 'all' || level !== 'all' || type !== 'all' || status !== 'all';

  return (
    <div className="lib-toolbar">
      <Field label={bilingual('Search documents', 'নথি খুঁজুন')}>
        {({ id, ...aria }) => (
          <input
            id={id}
            className="ls-input"
            type="search"
            value={query}
            placeholder={bilingual('Search by name, subject or tag', 'নাম, বিষয় বা ট্যাগ দিয়ে খুঁজুন')}
            onChange={(e) => setQuery(e.target.value)}
            {...aria}
          />
        )}
      </Field>

      <Field label={bilingual('Subject', 'বিষয়')}>
        {({ id }) => (
          <select id={id} className="ls-input" value={subject} onChange={(e) => setSubject(e.target.value)}>
            <option value="all">{bilingual('All subjects', 'সব বিষয়')}</option>
            {subjects.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
            <option value="__unsorted__">{bilingual('Unsorted', 'অসাজানো')}</option>
          </select>
        )}
      </Field>

      <Field
        label={bilingual('Class', 'শ্রেণি')}
        hint={bilingual('Untagged documents are under “No class tag”.', 'ট্যাগ ছাড়া নথি “শ্রেণি ট্যাগ নেই”-এর নিচে।')}
      >
        {({ id }) => (
          <select id={id} className="ls-input" value={level} onChange={(e) => setLevel(e.target.value)}>
            <option value="all">{bilingual('All classes', 'সব শ্রেণি')}</option>
            {levels.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
            <option value="__untagged__">{bilingual('No class tag', 'শ্রেণি ট্যাগ নেই')}</option>
          </select>
        )}
      </Field>

      <Field label={bilingual('Tag', 'ট্যাগ')}>
        {({ id }) => (
          <select id={id} className="ls-input" value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="all">{bilingual('Any tag', 'যেকোনো ট্যাগ')}</option>
            {tags.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        )}
      </Field>

      <Field label={bilingual('File type', 'ফাইল ধরন')}>
        {({ id }) => (
          <select id={id} className="ls-input" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="all">{bilingual('Any type', 'যেকোনো ধরন')}</option>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        )}
      </Field>

      <Field label={bilingual('Status', 'অবস্থা')}>
        {({ id }) => (
          <select id={id} className="ls-input" value={status} onChange={(e) => setStatus(e.target.value)}>
            {STATUS_FILTERS.map((s) => (
              <option key={s.id} value={s.id}>
                {bilingual(s.label, s.bnLabel)}
              </option>
            ))}
          </select>
        )}
      </Field>

      <Field label={bilingual('Sort by', 'সাজান')}>
        {({ id }) => (
          <select id={id} className="ls-input" value={sort} onChange={(e) => setSort(e.target.value)}>
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>
                {bilingual(s.label, s.bnLabel)}
              </option>
            ))}
          </select>
        )}
      </Field>

      {dirty ? (
        <Button
          variant="ghost"
          size="sm"
          icon="close"
          onClick={() => {
            setQuery('');
            setSubject('all');
            setTag('all');
            setLevel('all');
            setType('all');
            setStatus('all');
          }}
        >
          {bilingual('Clear filters', 'ফিল্টার মুছুন')}
        </Button>
      ) : null}
    </div>
  );
}

function CollectionsRail({ subjects, counts, subject, setSubject }) {
  return (
    <nav className="collections" aria-label={bilingual('Collections', 'সংগ্রহ')}>
      <p className="collections__title">{bilingual('Collections', 'সংগ্রহ')}</p>
      <ul className="collections__list">
        <li>
          <button
            type="button"
            className={`collections__item${subject === 'all' ? ' is-active' : ''}`}
            onClick={() => setSubject('all')}
          >
            <Icon name="library" size={15} />
            <span className="collections__name">{bilingual('All material', 'সব উপকরণ')}</span>
            <span className="collections__count">{counts.all}</span>
          </button>
        </li>
        {subjects.map((s) => (
          <li key={s}>
            <button
              type="button"
              className={`collections__item${subject === s ? ' is-active' : ''}`}
              onClick={() => setSubject(s)}
            >
              <Icon name="folder" size={15} />
              <span className="collections__name">{s}</span>
              <span className="collections__count">{counts.subjects[s] ?? 0}</span>
            </button>
          </li>
        ))}
        <li>
          <button
            type="button"
            className={`collections__item${subject === '__unsorted__' ? ' is-active' : ''}`}
            onClick={() => setSubject('__unsorted__')}
          >
            <Icon name="file" size={15} />
            <span className="collections__name">{bilingual('Unsorted', 'অসাজানো')}</span>
            <span className="collections__count">{counts.unsorted}</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}

export default function MaterialsPage() {
  const { materials, materialsState, refreshMaterials, config, notify } = useApp();
  const route = useRoute();
  // Only the id is held; the record itself is derived from the live list so an
  // organisation change or a refresh cannot leave the open panel showing stale
  // subject/tags/pin values.
  const [selectedId, setSelectedId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // A link like #/materials?id=<uuid> opens that document's inspector, so a
  // citation elsewhere in the app can send the student to the source file.
  useEffect(() => {
    const id = route.params.get('id');
    if (id && id !== selectedId) setSelectedId(id);
  }, [route.params, selectedId]);

  // Library filters. All client-side: the library is small and the learner
  // should see results as they type.
  const [query, setQuery] = useState('');
  const [subject, setSubject] = useState('all');
  const [tag, setTag] = useState('all');
  const [type, setType] = useState('all');
  const [status, setStatus] = useState('all');
  const [level, setLevel] = useState('all');
  // Class names for the tag filter, from the same catalogue the profile uses.
  const [levels, setLevels] = useState([]);
  useEffect(() => {
    let alive = true;
    api
      .curriculum()
      .then((data) => {
        if (alive) setLevels(data.levels ?? []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const [sort, setSort] = useState('newest');

  const onUploaded = useCallback(async () => {
    await refreshMaterials();
  }, [refreshMaterials]);

  const onDelete = useCallback(
    async (material) => {
      const confirmed = window.confirm(
        bilingual(
          `Remove “${material.name}”? Its passages and index entry are deleted too.`,
          `“${material.name}” মুছবেন? এর অংশ ও ইনডেক্স এন্ট্রিও মুছে যাবে।`,
        ),
      );
      if (!confirmed) return;
      setBusy(true);
      try {
        await api.deleteMaterial(material.id);
        notify(bilingual(`Removed ${material.name}`, `${material.name} মুছে ফেলা হয়েছে`), 'success');
        if (selectedId === material.id) setSelectedId(null);
        await refreshMaterials();
      } catch (err) {
        notify(err.message, 'error');
      } finally {
        setBusy(false);
      }
    },
    [notify, refreshMaterials, selectedId],
  );

  /** Organisation save from the inspector. The list refresh restores the row. */
  const onOrganised = useCallback(
    async (updated) => {
      await refreshMaterials();
      return updated;
    },
    [refreshMaterials],
  );

  const onTogglePin = useCallback(
    async (material) => {
      setBusy(true);
      try {
        await api.organiseMaterial(material.id, { pinned: !material.pinned });
        notify(
          material.pinned
            ? bilingual(`Unpinned ${material.name}`, `${material.name} আনপিন করা হয়েছে`)
            : bilingual(`Pinned ${material.name}`, `${material.name} পিন করা হয়েছে`),
          'success',
        );
        await refreshMaterials();
      } catch (err) {
        notify(err.message, 'error');
      } finally {
        setBusy(false);
      }
    },
    [notify, refreshMaterials],
  );

  const totals = useMemo(
    () => ({
      passages: materials.reduce((sum, m) => sum + (m.passageCount || 0), 0),
      bytes: materials.reduce((sum, m) => sum + (m.sizeBytes || 0), 0),
    }),
    [materials],
  );

  // Derived from the live library, so the open inspector always shows current
  // values. If the document was deleted, the panel closes itself.
  const selected = useMemo(
    () => materials.find((m) => m.id === selectedId) ?? null,
    [materials, selectedId],
  );

  /** Subjects in use, sorted. "Unsorted" is derived, never stored. */
  const subjects = useMemo(() => {
    const set = new Set(materials.map((m) => m.subject).filter(Boolean));
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [materials]);

  const tags = useMemo(() => {
    const set = new Set();
    for (const m of materials) for (const t of m.tags ?? []) set.add(t);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [materials]);

  const counts = useMemo(() => {
    const bySubject = {};
    let unsorted = 0;
    for (const m of materials) {
      if (m.subject) bySubject[m.subject] = (bySubject[m.subject] ?? 0) + 1;
      else unsorted += 1;
    }
    return { subjects: bySubject, unsorted, all: materials.length };
  }, [materials]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = materials.filter((m) => {
      if (subject !== 'all') {
        if (subject === '__unsorted__' ? m.subject : m.subject !== subject) return false;
      }
      if (tag !== 'all' && !(m.tags ?? []).includes(tag)) return false;
      // Untagged documents are never removed by the class tag itself; they are
      // one explicit filter choice, not a hidden bucket.
      if (level === '__untagged__' && m.levelId) return false;
      if (level !== 'all' && level !== '__untagged__' && m.levelId !== level) return false;
      if (type !== 'all' && (m.ext ?? '').replace('.', '') !== type) return false;
      if (status !== 'all' && m.status !== status) return false;
      if (needle) {
        const haystack = [m.name, m.subject ?? '', ...(m.tags ?? [])].join(' ').toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
    return sortMaterials(list, sort);
  }, [materials, query, subject, tag, level, type, status, sort]);

  return (
    <div className="page">
      <UploadPanel config={config} onUploaded={onUploaded} />

      {selected ? (
        <MaterialInspector
          material={selected}
          subjects={subjects}
          levels={levels}
          busy={busy}
          onOrganised={onOrganised}
          onClose={() => setSelectedId(null)}
          onDeleted={async (material) => {
            await onDelete(material);
          }}
        />
      ) : null}

      {materials.length === 0 && materialsState !== 'loading' && materialsState !== 'error' ? (
        <PageEmptyState
          accent="14, 165, 233"
          illustration={<MaterialsArt />}
          pills={[bilingual('Stays on this machine', 'এই মেশিনেই থাকে'), bilingual('Cited pages', 'উদ্ধৃত পৃষ্ঠা')]}
          title={bilingual('Your library is empty', 'আপনার লাইব্রেরি এখন খালি')}
          subtitle={bilingual(
            'Add a lecture note, a chapter, slides, your own notes or a photo of a page: PDF, Word (.docx, .doc), Markdown (.md), plain text (.txt), PNG and JPEG all work — in Bangla or English. Scanned pages and images are read with OCR.',
            'লেকচার নোট, অধ্যায়, স্লাইড, নিজের নোট বা পাতার ছবি যোগ করুন: PDF, Word (.docx, .doc), Markdown (.md), সাধারণ টেক্সট (.txt), PNG ও JPEG — বাংলা বা ইংরেজিতে চলবে। স্ক্যান করা পাতা ও ছবি OCR দিয়ে পড়া হয়।',
          )}
          primary={{
            label: bilingual('Upload a document', 'একটি নথি আপলোড করুন'),
            icon: 'upload',
            onClick: () => {
              const input = document.getElementById('material-file');
              if (!input) return;
              input.scrollIntoView({ behavior: 'smooth', block: 'center' });
              input.click();
            },
          }}
          sectionHeading={bilingual('What this library does', 'এই লাইব্রেরি কী করে')}
          features={[
            {
              icon: 'file',
              title: bilingual('The formats you already have', 'আপনার কাছে থাকা ফরম্যাট'),
              description: bilingual(
                'PDF, Word, Markdown, plain text and page photos. Scanned pages are read with OCR.',
                'PDF, Word, Markdown, সাধারণ টেক্সট ও পাতার ছবি। স্ক্যান করা পাতা OCR দিয়ে পড়া হয়।',
              ),
            },
            {
              icon: 'quote',
              title: bilingual('Page-level references', 'পৃষ্ঠা-পর্যায়ের সূত্র'),
              description: bilingual(
                'Every passage keeps the file and page it came from, so an answer can be checked.',
                'প্রতিটি অংশ তার ফাইল ও পৃষ্ঠা ধরে রাখে, তাই উত্তর যাচাই করা যায়।',
              ),
            },
            {
              icon: 'search',
              title: bilingual('Search across every document', 'সব নথিতে খোঁজ'),
              description: bilingual(
                'Text is split into passages and indexed on this machine, then searched in Bangla or English.',
                'লেখা অংশে ভাগ করে এই মেশিনেই ইনডেক্স হয়, তারপর বাংলা বা ইংরেজিতে খোঁজা যায়।',
              ),
            },
          ]}
        />
      ) : (
        <>
      <div className="library">
        <CollectionsRail subjects={subjects} counts={counts} subject={subject} setSubject={setSubject} />

        <Card
          title={bilingual('Library', 'লাইব্রেরি')}
          subtitle={
            materials.length
              ? bilingual(
                  `${filtered.length === materials.length ? `${materials.length} file${pluralise(materials.length, '', 's')}` : `Showing ${filtered.length} of ${materials.length}`} · ${formatNumber(totals.passages)} indexed passages · ${formatBytes(totals.bytes)} stored`,
                  `${filtered.length === materials.length ? `${materials.length}টি ফাইল` : `${materials.length}টির মধ্যে ${filtered.length}টি দেখানো হচ্ছে`} · ${formatNumber(totals.passages)}টি ইনডেক্স করা অংশ · ${formatBytes(totals.bytes)} সংরক্ষিত`,
                )
              : bilingual('Nothing uploaded yet.', 'এখনও কিছু আপলোড করা হয়নি।')
          }
          actions={
            <Button variant="ghost" size="sm" icon="refresh" onClick={() => refreshMaterials()}>
              {bilingual('Refresh', 'রিফ্রেশ')}
            </Button>
          }
        >
          <LibraryToolbar
            materials={materials}
            subjects={subjects}
            tags={tags}
            levels={levels}
            level={level}
            setLevel={setLevel}
            query={query}
            setQuery={setQuery}
            subject={subject}
            setSubject={setSubject}
            tag={tag}
            setTag={setTag}
            type={type}
            setType={setType}
            status={status}
            setStatus={setStatus}
            sort={sort}
            setSort={setSort}
          />

          {materialsState === 'loading' && materials.length === 0 ? (
            <LoadingPanel label={bilingual('Loading your library', 'আপনার লাইব্রেরি লোড হচ্ছে')} rows={3} />
          ) : materialsState === 'error' ? (
            <ErrorPanel
              error={error}
              title={bilingual('Could not load your library', 'আপনার লাইব্রেরি লোড করা যায়নি')}
              onRetry={async () => {
                setError(null);
                try {
                  await refreshMaterials();
                } catch (err) {
                  setError(err);
                }
              }}
            />
          ) : materials.length === 0 ? (
            <EmptyState
              icon="library"
              title={bilingual('No study material yet', 'এখনও কোনো পড়ার উপকরণ নেই')}
              description={bilingual(
                'Add a lecture note, a chapter, slides, your own notes or a photo of a page: PDF, Word (.docx, .doc), Markdown (.md), plain text (.txt), PNG and JPEG all work — in Bangla or English. Scanned pages and images are read with OCR.',
                'লেকচার নোট, অধ্যায়, স্লাইড, নিজের নোট বা পাতার ছবি যোগ করুন: PDF, Word (.docx, .doc), Markdown (.md), সাধারণ টেক্সট (.txt), PNG ও JPEG — বাংলা বা ইংরেজিতে চলবে। স্ক্যান করা পাতা ও ছবি OCR দিয়ে পড়া হয়।',
              )}
            />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon="search"
              title={bilingual('No document matches these filters', 'এই ফিল্টারে কোনো নথি মেলেনি')}
              description={bilingual(
                'Try a different subject, tag or file type — or clear the filters to see your whole library.',
                'অন্য বিষয়, ট্যাগ বা ফাইল ধরন দেখুন — অথবা ফিল্টার মুছে পুরো লাইব্রেরি দেখুন।',
              )}
              action={
                <Button
                  variant="secondary"
                  icon="close"
                  onClick={() => {
                    setQuery('');
                    setSubject('all');
                    setTag('all');
                    setType('all');
                    setStatus('all');
                  }}
                >
                  {bilingual('Clear filters', 'ফিল্টার মুছুন')}
                </Button>
              }
            />
          ) : (
            <ul className="material-list">
              {filtered.map((material) => (
                <MaterialRow
                  key={material.id}
                  material={material}
                  busy={busy}
                  onInspect={(m) => setSelectedId(m.id)}
                  onDelete={onDelete}
                  onTogglePin={onTogglePin}
                />
              ))}
            </ul>
          )}
        </Card>
      </div>

      <SearchPanel materials={materials} />
        </>
      )}

      <Alert tone="info" title={bilingual('How your files are handled', 'আপনার ফাইল কীভাবে পরিচালিত হয়')}>
        <p>
          {bilingual(
            'Files stay on this machine. Text is extracted, split into passages and indexed locally with BM25. Only the few passages retrieved for a question are ever sent to an AI provider, and never the whole document.',
            'ফাইল এই মেশিনেই থাকে। লেখা বের করে অংশে ভাগ করে BM25 দিয়ে স্থানীয়ভাবে ইনডেক্স করা হয়। কোনো প্রশ্নের জন্য যে কয়েকটি অংশ পাওয়া যায় শুধু সেগুলোই এআই প্রদানকারীর কাছে যায়, পুরো নথি কখনও নয়।',
          )}
        </p>
      </Alert>
    </div>
  );
}
