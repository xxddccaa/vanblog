'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import { ArchiveSummaryData } from '../../api/getArticles';
import { getTarget } from '../Link/tools';
import SectionHeading from '../SectionHeading';
import styles from '../../styles/directory.module.css';

export default function ArchiveSummaryPage(props: {
  title: string;
  description: string;
  summary: ArchiveSummaryData;
  basePath: string;
  openArticleLinksInNewWindow: boolean;
  selectedYear?: string;
}) {
  const years = useMemo(() => {
    if (!props.selectedYear) {
      return props.summary.years || [];
    }
    return (props.summary.years || []).filter((item) => item.year === props.selectedYear);
  }, [props.selectedYear, props.summary.years]);

  const totalArticles = years.reduce((sum, year) => sum + Number(year.articleCount || 0), 0);

  return (
    <section
      aria-label={props.description}
      className={`vb-surface-card card-shadow ${styles.directory}`}
    >
      <SectionHeading
        kind="archive"
        title={props.title}
        meta={`共 ${totalArticles} 篇文章 · 按月归档`}
      />

      <div className="space-y-6">
        {years.map((year) => (
          <section key={year.year} className="rounded-vb-md border border-vb-border p-4 md:p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 className={styles.archiveYear}>{year.year} 年</h2>
                <div className={styles.archiveCount}>{year.articleCount} 篇文章</div>
              </div>
              <Link
                href={`${props.basePath}/${year.year}`}
                target={getTarget(props.openArticleLinksInNewWindow)}
                className="text-sm text-vb-accent hover:underline"
              >
                查看年份目录
              </Link>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {year.months.map((month) => (
                <Link
                  key={`${year.year}-${month.month}`}
                  href={`${props.basePath}/${year.year}/${month.month}`}
                  target={getTarget(props.openArticleLinksInNewWindow)}
                  className="rounded-vb-sm border border-vb-border px-4 py-3 transition hover:border-vb-accent hover:bg-vb-accent-soft"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className={styles.archiveMonth}>
                        {year.year} / {month.month}
                      </div>
                      <div className={styles.archiveCount}>{month.articleCount} 篇文章</div>
                    </div>
                    <div className="text-vb-ink-muted">›</div>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        ))}
      </div>
    </section>
  );
}
