/**
 * NoticeList — what the stay still owes the desk, above the highlight card (specs/sas/arrival-sas-rework.md rules 12-13): one line each, a small red
 * exclamation badge like a phone notification. A notice with detail (the complement) opens its sheet; the caution notice has none.
 *
 * Props: `notices` (`[{ kind, text, amount?, detail? }]`, the server's), `onOpen(notice)`.
 */
import Icon from './Icon';

export default function NoticeList({ notices, onOpen }) {
  if (!notices || !notices.length) return null;
  return (
    <div className="notices">
      {notices.map((n) => {
        const body = (
          <>
            <span className="bang" aria-hidden="true">!</span>
            <span className="ntext">{n.text}</span>
            {n.detail ? <Icon name="chev" /> : null}
          </>
        );
        return n.detail ? (
          <button key={n.kind} type="button" className="notice" onClick={() => onOpen(n)}>{body}</button>
        ) : (
          <div key={n.kind} className="notice static" role="status">{body}</div>
        );
      })}
    </div>
  );
}
