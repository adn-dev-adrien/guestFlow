/** VideoBlock — one video with its poster; it never starts by itself (`video`). */
export default function VideoBlock({ block }) {
  if (!block.url) return null;
  return (
    <figure className="bimg">
      <video controls playsInline preload="metadata" poster={(block.poster && (block.poster.url || block.poster)) || undefined} src={block.url} aria-label={block.caption || undefined} />
      {block.caption ? <figcaption>{block.caption}</figcaption> : null}
    </figure>
  );
}
