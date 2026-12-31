import { Spin, Empty, Segmented } from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getWelcomeData } from '@/services/van-blog/api';
import { getPathname } from '@/services/van-blog/getPathname';
import { getRecentTimeDes } from '@/services/van-blog/tool';
import style from '../index.less';
import NumSelect from '@/components/NumSelect';
import { useNum } from '@/services/van-blog/useNum';
import {
  UserOutlined,
  EyeOutlined,
  ClockCircleOutlined,
  LinkOutlined,
  TrophyOutlined,
  FireOutlined,
  GlobalOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { Column } from '@ant-design/plots';
import { getWelcomeAxisStyle, useWelcomeThemePalette } from '../theme';

const formatVisitTime = (time) => (time ? getRecentTimeDes(time) : '暂无访问时间');

const Viewer = ({ compact = false }) => {
  const [data, setData] = useState<any>();
  const [loading, setLoading] = useState(true);
  const [num, setNum] = useNum(5);
  const [rankMode, setRankMode] = useState('topViewer');
  const palette = useWelcomeThemePalette();

  const fetchData = useCallback(async () => {
    const { data: res } = await getWelcomeData('viewer', 5, num);
    setData(res);
  }, [num]);

  useEffect(() => {
    setLoading(true);
    fetchData().finally(() => {
      setLoading(false);
    });
  }, [fetchData]);

  const recentHref = data?.siteLastVisitedPathname;
  const recentVisitTime = formatVisitTime(data?.siteLastVisitedTime);
  const totalVisited = data?.totalVisited ?? 0;
  const totalViewer = data?.totalViewer ?? 0;

  const formatPathLabel = useCallback((pathname) => {
    if (!pathname) {
      return '未知路径';
    }
    if (pathname === '/') {
      return '首页 /';
    }
    if (pathname.length <= 36) {
      return pathname;
    }
    return `${pathname.slice(0, 33)}...`;
  }, []);

  const topArticlesConfig = useMemo(
    () => ({
      data: (data?.topViewer || []).slice(0, num).map((article) => ({
        title: article.title.length > 15 ? `${article.title.substring(0, 15)}...` : article.title,
        viewer: article.viewer,
        visited: article.visited,
      })),
      xField: 'title',
      yField: 'viewer',
      height: 320,
      style: {
        fill: palette.chartColors.accent[0],
        radiusTopLeft: 4,
        radiusTopRight: 4,
      },
      axis: {
        x: {
          ...getWelcomeAxisStyle(palette),
          labelAutoHide: true,
          labelAutoRotate: false,
        },
        y: getWelcomeAxisStyle(palette, true),
      },
      tooltip: {
        items: [{ channel: 'y', name: '访问量' }],
      },
      label: {
        text: 'viewer',
        position: 'top',
        style: {
          textBaseline: 'bottom',
          dy: -4,
          fill: palette.chartLabel,
          fontSize: 12,
        },
      },
    }),
    [data?.topViewer, num, palette],
  );

  const kpiItems = [
    {
      icon: <TeamOutlined />,
      value: totalVisited,
      label: '总访客数',
      trend:
        totalViewer > 0 ? `访客数 / 访问数 ${Math.round((totalVisited / totalViewer) * 100)}%` : null,
    },
    {
      icon: <EyeOutlined />,
      value: totalViewer,
      label: '总访问数',
      trend:
        totalVisited > 0 ? `人均访问 ${Math.round((totalViewer / totalVisited) * 100) / 100} 次` : null,
    },
    {
      icon: <TrophyOutlined />,
      value: data?.maxArticleVisited || 0,
      label: '单篇最高访客数',
    },
    {
      icon: <FireOutlined />,
      value: data?.maxArticleViewer || 0,
      label: '单篇最高访问量',
    },
  ];

  const renderPanel = ({ title, icon, extra, children }: { title: any; icon?: any; extra?: any; children?: any }) => (
    <section className={style['chart-container']}>
      <div className={style['chart-header']}>
        <div className={style['chart-title']}>
          {icon}
          <span>{title}</span>
        </div>
        {extra ? <div className={style['chart-extra']}>{extra}</div> : null}
      </div>
      {children}
    </section>
  );

  const renderRankList = ({ items, emptyText, renderTitle, renderMeta }) => {
    if (!items.length) {
      return <div className={style['rank-list-empty']}>{renderEmptyChart(emptyText)}</div>;
    }

    return (
      <div className={style['article-list-modern']}>
        {items.map((item, index) => (
          <div key={item.key} className={style['article-item']}>
            <div className={style['article-itemRow']}>
              <div
                className={`${style['rank-badge']} ${
                  index < 3 ? style['rank-badge-top'] : style['rank-badge-neutral']
                }`}
                style={index < 3 ? { background: palette.chartColors.series[index] } : undefined}
              >
                {index + 1}
              </div>
              <div className={style['article-itemBody']}>
                <div className={style['article-title']}>{renderTitle(item)}</div>
                <div className={style['article-meta']}>{renderMeta(item)}</div>
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  const renderEmptyChart = (description) => (
    <div className={style['chart-empty']}>
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={description} />
    </div>
  );

  const compactRankViews = {
    topViewer: {
      title: '热门文章',
      items: (data?.topViewer || []).slice(0, num).map((article) => ({
        key: `top-${article.id}`,
        title: article.title,
        meta: `${article.viewer} 次访问 · ${article.visited} 位访客`,
        href: `/post/${getPathname(article)}`,
      })),
    },
    recentVisit: {
      title: '最近访问',
      items: (data?.recentVisitArticles || []).slice(0, num).map((article) => ({
        key: `recent-${article.id}`,
        title: article.title,
        meta: formatVisitTime(article.lastVisitedTime),
        href: `/post/${getPathname(article)}`,
      })),
    },
    topPath: {
      title: '热门路径',
      items: (data?.topVisitedPaths || []).slice(0, num).map((item, index) => ({
        key: `path-${item.pathname}-${index}`,
        title: formatPathLabel(item.pathname),
        meta: `${item.viewer} 次访问 · ${item.visited} 位访客`,
        pathname: item.pathname,
      })),
    },
    recentPath: {
      title: '最近活跃',
      items: (data?.recentVisitedPaths || []).slice(0, num).map((item, index) => ({
        key: `recent-path-${item.pathname}-${index}`,
        title: formatPathLabel(item.pathname),
        meta: formatVisitTime(item.lastVisitedTime),
        pathname: item.pathname,
      })),
    },
  };

  const compactRankView = compactRankViews[rankMode];

  return (
    <div className={style['welcome-tab-panel']}>
      <Spin spinning={loading}>
        <div className={style['section-stack']}>
          <section className={style['kpi-grid']}>
            {kpiItems.map((item) => (
              <div key={item.label} className={style['stat-card']}>
                <div className={style['stat-icon']}>{item.icon}</div>
                <div className={style['stat-number']}>{item.value}</div>
                <div className={style['stat-label']}>{item.label}</div>
                {item.trend ? <div className={style['stat-trend']}>{item.trend}</div> : null}
              </div>
            ))}
          </section>

          {renderPanel({
            title: '最近访问活动',
            icon: <ClockCircleOutlined className={style['chart-icon']} />,
            children: (
              <div className={style['section-grid-2']}>
                <div className={style['insight-item']}>
                  <div className={style['insight-label']}>最近访问时间</div>
                  <div className={style['insight-value']}>{recentVisitTime}</div>
                </div>
                <div className={style['insight-item']}>
                  <div className={style['insight-label']}>最近访问路径</div>
                  <div className={style['insight-value']}>
                    {recentHref ? (
                      <a
                        href={recentHref}
                        target="_blank"
                        rel="noreferrer"
                        className={style['timeline-link']}
                      >
                        {recentHref}
                      </a>
                    ) : (
                      '暂无访问记录'
                    )}
                  </div>
                </div>
              </div>
            ),
          })}

          {compact ? (
            renderPanel({
              title: compactRankView.title,
              icon: <TrophyOutlined className={style['chart-icon']} />,
              extra: (
                <>
                  <div className={style['chart-switch']}>
                    <Segmented
                      size="small"
                      value={rankMode}
                      onChange={setRankMode}
                      options={[
                        { label: '热门文章', value: 'topViewer' },
                        { label: '最近访问', value: 'recentVisit' },
                        { label: '热门路径', value: 'topPath' },
                        { label: '最近活跃', value: 'recentPath' },
                      ]}
                    />
                  </div>
                  <NumSelect d="条" value={num} setValue={setNum} />
                </>
              ),
              children: renderRankList({
                items: compactRankView.items,
                emptyText: `${compactRankView.title}暂无数据`,
                renderTitle: (item) =>
                  item.href ? (
                    <a
                      href={item.href}
                      target="_blank"
                      rel="noreferrer"
                      className={style['timeline-link']}
                    >
                      {item.title}
                    </a>
                  ) : (
                    item.title
                  ),
                renderMeta: (item) => <span className={style['meta-item']}>{item.meta}</span>,
              }),
            })
          ) : (
            <div className={style['section-grid-sidebar']}>
              {renderPanel({
                title: '热门文章访问量排行',
                icon: <TrophyOutlined className={style['chart-icon']} />,
                extra: <NumSelect d="条" value={num} setValue={setNum} />,
                children: topArticlesConfig.data.length ? (
                  <Column {...topArticlesConfig} />
                ) : (
                  renderEmptyChart('暂无热门文章')
                ),
              })}
              <div className={style['sidebar-stack']}>
                {renderPanel({
                  title: '最近访问的文章',
                  icon: <ClockCircleOutlined className={style['chart-icon']} />,
                  extra: <NumSelect d="条" value={num} setValue={setNum} />,
                  children: renderRankList({
                    items: (data?.recentVisitArticles || []).slice(0, num).map((article) => ({
                      key: article.id,
                      title: article.title,
                      href: `/post/${getPathname(article)}`,
                      meta: formatVisitTime(article.lastVisitedTime),
                    })),
                    emptyText: '暂无最近访问文章',
                    renderTitle: (item) => (
                      <a
                        href={item.href}
                        target="_blank"
                        rel="noreferrer"
                        className={style['timeline-link']}
                      >
                        {item.title}
                      </a>
                    ),
                    renderMeta: (item) => (
                      <span className={style['meta-item']}>
                        <ClockCircleOutlined className={style['meta-icon']} />
                        {item.meta}
                      </span>
                    ),
                  }),
                })}
                {renderPanel({
                  title: '访问量 TOP 榜',
                  icon: <FireOutlined className={style['chart-icon']} />,
                  extra: <NumSelect d="条" value={num} setValue={setNum} />,
                  children: renderRankList({
                    items: (data?.topViewer || []).slice(0, num).map((article) => ({
                      key: article.id,
                      title: article.title,
                      href: `/post/${getPathname(article)}`,
                      viewer: article.viewer,
                      visited: article.visited,
                    })),
                    emptyText: '暂无热门文章',
                    renderTitle: (item) => (
                      <a
                        href={item.href}
                        target="_blank"
                        rel="noreferrer"
                        className={style['timeline-link']}
                      >
                        {item.title}
                      </a>
                    ),
                    renderMeta: (item) => (
                      <>
                        <span className={style['meta-item']}>
                          <EyeOutlined className={style['meta-icon']} />
                          {item.viewer} 次访问
                        </span>
                        <span className={style['meta-item']}>
                          <UserOutlined className={style['meta-icon']} />
                          {item.visited} 位访客
                        </span>
                      </>
                    ),
                  }),
                })}
                {renderPanel({
                  title: '热门访问路径',
                  icon: <LinkOutlined className={style['chart-icon']} />,
                  children: renderRankList({
                    items: (data?.topVisitedPaths || []).slice(0, num).map((item, index) => ({
                      key: `${item.pathname}-${index}`,
                      title: formatPathLabel(item.pathname),
                      viewer: item.viewer,
                      visited: item.visited,
                    })),
                    emptyText: '暂无路径数据',
                    renderTitle: (item) => item.title,
                    renderMeta: (item) => (
                      <>
                        <span className={style['meta-item']}>
                          <EyeOutlined className={style['meta-icon']} />
                          {item.viewer} 次访问
                        </span>
                        <span className={style['meta-item']}>
                          <UserOutlined className={style['meta-icon']} />
                          {item.visited} 位访客
                        </span>
                      </>
                    ),
                  }),
                })}
                {renderPanel({
                  title: '最近活跃路径',
                  icon: <GlobalOutlined className={style['chart-icon']} />,
                  children: renderRankList({
                    items: (data?.recentVisitedPaths || []).slice(0, num).map((item, index) => ({
                      key: `${item.pathname}-recent-${index}`,
                      title: formatPathLabel(item.pathname),
                      lastVisitedTime: item.lastVisitedTime,
                    })),
                    emptyText: '暂无最近活跃路径',
                    renderTitle: (item) => item.title,
                    renderMeta: (item) => (
                      <span className={style['meta-item']}>
                        <ClockCircleOutlined className={style['meta-icon']} />
                        {formatVisitTime(item.lastVisitedTime)}
                      </span>
                    ),
                  }),
                })}
              </div>
            </div>
          )}
        </div>
      </Spin>
    </div>
  );
};

export default Viewer;
