import { useEffect, useRef } from 'react';
import Headroom from 'headroom.js';
import MarkdownTocBar from '../MarkdownTocBar';
import type { NavItem } from '../MarkdownTocBar/dom';
export default function (props: { content?: string; items?: NavItem[]; showSubMenu: 'true' | 'false' }) {
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = cardRef.current;
    if (el) {
      const headroom = new Headroom(el, {
        classes: {
          initial: `side-bar${props.showSubMenu == 'true' ? '' : ' no-submenu'}`,
          pinned: 'side-bar-pinned',
          unpinned: 'side-bar-unpinned',
          top: 'side-bar-top',
          notTop: 'side-bar-not-top',
        },
      });
      headroom.init();
      return () => headroom.destroy();
    }
  }, [props.showSubMenu]);
  return (
    <div ref={cardRef} className="sticky" id="toc-card">
      <div
        id="toc-container"
        className="vb-surface-card w-full card-shadow overflow-y-auto pb-2"
        style={{ maxHeight: 'calc(100vh - 200px)' }}
      >
        <MarkdownTocBar content={props.content} items={props.items} headingOffset={56} />
      </div>
    </div>
  );
}
