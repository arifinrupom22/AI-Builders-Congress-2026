/**
 * The AI Teacher conversation.
 *
 * Every question and every answer stays in one column, newest at the bottom,
 * the way a chat app shows a conversation. The student reads the whole thread
 * instead of one answer on a separate page, and a follow-up continues from the
 * messages above it.
 *
 * The thread only shows stored messages; the answer being written is passed as
 * `liveAnswer` and drawn at the end until the checked answer replaces it.
 */
import { useEffect, useRef } from 'react';
import { RichText } from '../lib/markdown.jsx';
import { Icon } from './Icons.jsx';
import { BuildResult } from './BuildResult.jsx';

const KIND_NOTE = {
  general: { en: 'General knowledge', bn: 'সাধারণ জ্ঞান' },
  chat: { en: 'Conversation', bn: 'কথোপকথন' },
  no_materials: { en: 'Library empty', bn: 'লাইব্রেরি খালি' },
  insufficient_material: { en: 'Not in your material', bn: 'উপকরণে নেই' },
  ai_unavailable: { en: 'AI did not answer', bn: 'এআই উত্তর দেয়নি' },
  clarification: { en: 'Confirm the term', bn: 'শব্দটি নিশ্চিত করুন' },
  practice: { en: 'Practice from your material', bn: 'উপকরণ থেকে অনুশীলন' },
  build: { en: 'Built from your material', bn: 'আপনার উপকরণ থেকে তৈরি' },
};

export function ChatThread({ sessionId, messages = [], liveAnswer = '', asking = false, bn = false, onOpenAnswer }) {
  const endRef = useRef(null);
  const count = messages.length;

  // Keep the newest turn in view inside the conversation panel. scrollIntoView
  // can also move the document and neighboring layout, which makes the whole
  // chat page jump when a new thread starts or a streamed answer grows.
  useEffect(() => {
    if (count === 0 && !liveAnswer) return;
    const thread = endRef.current;
    const panel = thread?.closest('.chat__thread-card .ls-card__body');
    if (panel) panel.scrollTop = panel.scrollHeight;
  }, [count, liveAnswer]);

  const open = (index) => {
    onOpenAnswer?.(index);
  };

  return (
    <div className="chat-thread" aria-live="polite">
      {messages.map((message, index) => {
        if (message.role === 'user') {
          return (
            <div className="chat-turn chat-turn--user" key={`u${index}`}>
              <p className="chat-turn__bubble">{message.content}</p>
            </div>
          );
        }
        const note = KIND_NOTE[message.kind];
        return (
          <article className="chat-turn chat-turn--ai" key={`a${index}`}>
            <div className="chat-turn__avatar" aria-hidden="true">
              <Icon name="teacher" size={16} />
            </div>
            <div className="chat-turn__body">
              <RichText
                text={message.content ?? ''}
                citations={message.citations ?? []}
                onCitation={() => open(index)}
                className="chat-turn__text"
              />
              {message.build ? <BuildResult build={message.build} bn={bn} /> : null}
              <div className="chat-turn__foot">
                {note ? <span className="chat-turn__note">{bn ? note.bn : note.en}</span> : null}
                {sessionId ? (
                  <a className="chat-turn__link" href={`#/chat/answer?session=${encodeURIComponent(sessionId)}&m=${index}`}>
                    <Icon name="external" size={13} />
                    <span>{bn ? 'উৎস ও বিস্তারিত' : 'Sources and detail'}</span>
                  </a>
                ) : null}
              </div>
            </div>
          </article>
        );
      })}

      {asking ? (
        <article className="chat-turn chat-turn--ai">
          <div className="chat-turn__avatar" aria-hidden="true">
            <Icon name="teacher" size={16} />
          </div>
          <div className="chat-turn__body">
            {liveAnswer ? (
              <>
                <RichText text={liveAnswer} citations={[]} className="chat-turn__text" />
                <span className="msg__caret" aria-hidden="true" />
              </>
            ) : (
              <p className="chat-turn__typing">
                {bn ? 'আপনার উপকরণ থেকে উত্তর লেখা হচ্ছে…' : 'Writing the answer from your material…'}
              </p>
            )}
          </div>
        </article>
      ) : null}

      <div ref={endRef} />
    </div>
  );
}

export default ChatThread;
