import React from 'react';
import styles from './index.module.css';

export default function SectionHeading({
  kind,
  title,
  meta,
  visuallyHidden = false,
}: {
  kind: 'tag' | 'category' | 'timeline' | 'link' | 'moment' | 'nav' | 'about' | 'archive' | 'series' | 'works';
  title: string;
  meta?: React.ReactNode;
  visuallyHidden?: boolean;
}) {
  return (
    <header
      className={visuallyHidden ? styles.srOnly : styles.heading}
      data-section={kind}
      data-visually-hidden={visuallyHidden ? 'true' : undefined}
    >
      <h1 className="font-vb-heading">{title}</h1>
      {meta && <div className={styles.meta}>{meta}</div>}
    </header>
  );
}
