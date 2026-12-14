import React from 'react';
import styles from './index.module.css';

export default function SectionHeading({
  kind,
  title,
  meta,
}: {
  kind: 'tag' | 'category' | 'timeline' | 'link' | 'moment' | 'nav' | 'about' | 'archive' | 'series' | 'works';
  title: string;
  meta?: React.ReactNode;
}) {
  return (
    <header className={styles.heading} data-section={kind}>
      <h1 className="font-vb-heading">{title}</h1>
      {meta && <div className={styles.meta}>{meta}</div>}
    </header>
  );
}
