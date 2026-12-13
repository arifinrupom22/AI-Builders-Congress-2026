/**
 * Online/offline status and install prompt.
 *
 * The banner states what still works without a connection. It never implies that
 * AI generation or new uploads work offline.
 */
import { useEffect, useState } from 'react';
import { useApp } from '../store/AppContext.jsx';
import { Icon } from './Icons.jsx';

export function PwaStatus() {
  const { language } = useApp();
  const bn = language === 'bn';
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [installPrompt, setInstallPrompt] = useState(null);
  const [installed, setInstalled] = useState(
    () => window.matchMedia?.('(display-mode: standalone)')?.matches === true,
  );

  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    const onPrompt = (event) => {
      event.preventDefault();
      setInstallPrompt(event);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
    };
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => null);
    setInstallPrompt(null);
  };

  return (
    <>
      {!online ? (
        <div className="offline-banner" role="status" aria-live="polite">
          <Icon name="alert" size={15} />
          <span>
            {bn
              ? 'আপনি অফলাইনে আছেন। আগে লোড করা উপকরণ, ফ্ল্যাশকার্ড ও পরিকল্পনা দেখা যাবে। নতুন প্রশ্ন, কুইজ ও আপলোডের জন্য ইন্টারনেট লাগবে।'
              : 'You are offline. Previously loaded materials, flashcards and plans stay readable. New questions, quizzes and uploads need a connection.'}
          </span>
        </div>
      ) : null}
      {installPrompt && !installed ? (
        <div className="install-banner" role="status">
          <Icon name="download" size={15} />
          <span>{bn ? 'LearnSphere অ্যাপ হিসেবে ইনস্টল করুন।' : 'Install LearnSphere as an app.'}</span>
          <button type="button" className="ls-btn ls-btn--secondary ls-btn--sm" onClick={install}>
            {bn ? 'ইনস্টল' : 'Install'}
          </button>
          <button
            type="button"
            className="toast__close"
            aria-label={bn ? 'বন্ধ করুন' : 'Dismiss'}
            onClick={() => setInstallPrompt(null)}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      ) : null}
    </>
  );
}

export default PwaStatus;
