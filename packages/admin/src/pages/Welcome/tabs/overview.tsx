import NumSelect from '@/components/NumSelect';
import { getWelcomeData, getWelcomeInsights } from '@/services/van-blog/api';
import { useNum } from '@/services/van-blog/useNum';
import { Area, Line } from '@ant-design/plots';
import { Empty, Segmented, Spin, Tag } from 'antd';
import {
  BarChartOutlined,
  CalendarOutlined,
  EyeOutlined,
  FileTextOutlined,
  UserOutlined,
  EditOutlined,
  PlusOutlined,
  FolderOpenOutlined,
  ThunderboltOutlined,
  ApartmentOutlined,
  HeartOutlined,
} from '@ant-design/icons';
import { history } from '@umijs/max';
import { useCallback, useEffect, useMemo, useState } from 'react';
import RecentComments from '../RecentComments';
import style from '../index.less';
import { useWelcomeThemePalette } from '../theme';

const OverView = ({ compact = false }) => {
  const [data, setData] = useState<any>();
  const [insights, setInsights] = useState(null);
  const [loading, setLoading] = useState(true);
  const [num, setNum] = useNum(5);
  const [trendMode, setTrendMode] = useState('visited');
  const palette = useWelcomeThemePalette();

  const fetchData = useCallback(async () => {
    const [{ data: res }, insightsRes] = await Promise.all([
      getWelcomeData('overview', num),
      typeof getWelcomeInsights === 'function'
        ? getWelcomeInsights(7, 5).catch(() => ({ data: null }))
        : Promise.resolve({ data: null }),
    ]);
    setData(res);
    setInsights(insightsRes?.data || null);
  }, [num]);

  useEffect(() => {
    setLoading(true);
    fetchData().finally(() => {
      setLoading(false);
    });
  }, [fetchData]);

  const eachData = useMemo(
    () =>
      (data?.viewer?.grid?.each || []).map((item) => ({
        date: item.date,
        访客数: item.visited,
        访问量: item.viewer,
      })),
    [data],
  );

  const totalData = useMemo(
    () =>
      (data?.viewer?.grid?.total || []).map((item) => ({
        date: item.date,
        访客数: item.visited,
        访问量: item.viewer,
      })),
    [data],
  );

  const interestingMetrics = useMemo(() => {
    if (!data) return null;

    const articleNum = data?.total?.articleNum || 0;
    const wordCount = data?.total?.wordCount || 0;
    const totalViewer = data?.viewer?.now?.viewer || 0;
    const totalVisited = data?.viewer?.now?.visited || 0;

    return {
      avgWordsPerArticle: articleNum > 0 ? Math.round(wordCount / articleNum) : 0,
      avgViewerPerArticle: articleNum > 0 ? Math.round(totalViewer / articleNum) : 0,
      viewsPerVisitor: totalVisited > 0 ? Math.round((totalViewer / totalVisited) * 10) / 10 : 0,
    };
  }, [data]);

  const visitors = trendMode === 'visited';
  const metric = visitors ? '访客数' : '访问量';
  const trendConfig = useMemo(() => {
    const color = palette.chartColors.primary[0];
    return {
      xField: 'date',
      yField: metric,
      height: compact ? 190 : 220,
      axis: {
        x: {
          labelFill: palette.chartLabel,
          labelAutoHide: true,
          labelAutoRotate: false,
          labelFormatter: (date) => String(date).slice(5),
        },
        y: {
          labelFill: palette.chartLabel,
          gridStroke: palette.chartGrid,
          tickFilter: Number.isInteger,
        },
      },
      style: visitors
        ? { fill: color, fillOpacity: 0.12 }
        : { stroke: color, lineWidth: 2 },
      line: visitors ? { style: { stroke: color, lineWidth: 2 } } : undefined,
      point: { size: compact ? 2 : 3, style: { fill: color, stroke: color } },
    };
  }, [compact, metric, palette, visitors]);

  const kpiItems = [
    {
      icon: <FileTextOutlined />,
      value: data?.total?.articleNum || 0,
      label: '文章总数',
      trend: `平均 ${interestingMetrics?.avgWordsPerArticle || 0} 字/篇`,
    },
    {
      icon: <EditOutlined />,
      value: data?.total?.wordCount || 0,
      label: '总字数',
    },
    {
      icon: <UserOutlined />,
      value: data?.viewer?.now?.visited || 0,
      label: '总访客数',
      trend: `人均访问 ${interestingMetrics?.viewsPerVisitor || 0} 次`,
    },
    {
      icon: <EyeOutlined />,
      value: data?.viewer?.now?.viewer || 0,
      label: '总访问数',
      trend: `今日新增 ${data?.viewer?.add?.viewer || 0} 次`,
    },
  ];

  const todayMetrics = [
    {
      label: '今日新增访客',
      value: data?.viewer?.add?.visited || 0,
      helper: '近一天新增独立访客',
    },
    {
      label: '今日新增访问',
      value: data?.viewer?.add?.viewer || 0,
      helper: '近一天新增访问次数',
    },
    {
      label: '平均文章访问量',
      value: interestingMetrics?.avgViewerPerArticle || 0,
      helper: '累计访问量 ÷ 文章总数',
    },
  ];

  const quickActions = [
    {
      key: 'article',
      label: '写新文章',
      icon: <PlusOutlined />,
      path: '/article',
    },
    {
      key: 'draft',
      label: '草稿箱',
      icon: <FolderOpenOutlined />,
      path: '/draft',
    },
    {
      key: 'moment',
      label: '发一条动态',
      icon: <ThunderboltOutlined />,
      path: '/moment',
    },
    {
      key: 'mindmap',
      label: '思维导图',
      icon: <ApartmentOutlined />,
      path: '/mindmap',
    },
  ];

  const renderTrend = (series) => {
    if (!series.length) {
      return (
        <div className={style['chart-empty']}>
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无访问数据" />
        </div>
      );
    }
    if (series.length === 1) {
      const [sample] = series;
      return (
        <div className={style['trend-sample']} data-testid="welcome-sample">
          <span>{sample.date}</span>
          <strong>{sample[metric]}</strong>
          <span>记录满两天后显示趋势</span>
        </div>
      );
    }
    const Chart = visitors ? Area : Line;
    return <Chart {...trendConfig} data={series} />;
  };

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

  const renderMetricList = (items) => (
    <div className={style['metric-list']}>
      {items.map((item) => (
        <div key={item.label}>
          <div className={style['metric-row-head']}>
            <span className={style['metric-label']}>{item.label}</span>
            <span className={style['metric-value']}>{item.value}</span>
          </div>
          {item.helper ? <div className={style['metric-helper']}>{item.helper}</div> : null}
        </div>
      ))}
    </div>
  );

  return (
    <div className={style['welcome-tab-panel']}>
      <Spin spinning={loading}>
        <div className={style['section-stack']}>
          <section
            className={style['quick-actions']}
            aria-label="快捷操作"
            data-testid="welcome-bento-quick-actions"
          >
            {quickActions.map((action) => (
              <button
                key={action.key}
                type="button"
                className={style['quick-action']}
                data-testid={`welcome-quick-action-${action.key}`}
                onClick={() => history.push(action.path)}
              >
                {action.icon}
                {action.label}
              </button>
            ))}
          </section>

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

          <section className={style['chart-container']} data-testid="welcome-trends">
            <div className={style['chart-header']}>
              <div className={style['chart-title']}>
                <BarChartOutlined className={style['chart-icon']} />
                流量趋势
              </div>
              <div className={style['chart-extra']}>
                <Segmented
                  size="small"
                  value={trendMode}
                  onChange={setTrendMode}
                  options={[
                    { label: '访客数', value: 'visited' },
                    { label: '访问量', value: 'viewer' },
                  ]}
                />
                <NumSelect d="天" value={num} setValue={setNum} />
              </div>
            </div>
            <div className={style['section-grid-2']}>
              <div>
                <h3 className={style['trend-title']}>每日{metric}</h3>
                {renderTrend(eachData)}
              </div>
              <div>
                <h3 className={style['trend-title']}>累计{metric}</h3>
                {renderTrend(totalData)}
              </div>
            </div>
          </section>

          <div className={style['section-grid-sidebar']}>
            <RecentComments />
            {renderPanel({
              title: '访问概况',
              icon: <CalendarOutlined className={style['chart-icon']} />,
              children: renderMetricList(todayMetrics),
            })}
          </div>

          {insights ? (
            <section
              className={style['chart-container']}
              data-testid="welcome-content-insights"
              aria-label="内容洞察"
            >
              <div className={style['chart-header']}>
                <div className={style['chart-title']}>
                  <HeartOutlined className={style['chart-icon']} />
                  <span>内容洞察</span>
                </div>
                <span className={style['metric-helper']}>
                  专栏 · HTML 作品 · 近 {insights.days || 7} 天互动
                </span>
              </div>

              <div className={style['section-grid-3']}>
                <div className={style['insight-item']}>
                  <div className={style['insight-label']}>已公开专栏</div>
                  <div className={style['insight-value']} data-testid="insight-published-series">
                    {insights.publishedSeries ?? 0}
                  </div>
                  <div className={style['insight-copy']}>
                    共 {insights.totalPublishedSeries ?? 0} 个已发布专栏
                  </div>
                </div>
                <div className={style['insight-item']}>
                  <div className={style['insight-label']}>HTML 交互作品</div>
                  <div className={style['insight-value']} data-testid="insight-published-works">
                    {insights.publishedWorks ?? 0}
                  </div>
                  <div className={style['insight-copy']}>仅统计公开可发现作品</div>
                </div>
                <div className={style['insight-item']}>
                  <div className={style['insight-label']}>累计有效表态</div>
                  <div className={style['insight-value']} data-testid="insight-active-reactions">
                    {insights.activeReactions ?? 0}
                  </div>
                  <div className={style['insight-copy']}>
                    近 {insights.days || 7} 天新增 {insights.periodReactions ?? 0} 次
                  </div>
                </div>
              </div>

              <div className={style['section-grid-2']} style={{ marginTop: 16 }}>
                <div>
                  <h3 className={style['trend-title']}>最受好评文章</h3>
                  {Array.isArray(insights.topReactedArticles) &&
                  insights.topReactedArticles.length > 0 ? (
                    <div className={style['article-list-modern']}>
                      {insights.topReactedArticles.map((item, idx) => (
                        <button
                          key={item.id}
                          type="button"
                          data-testid={`insight-top-reacted-${item.id}`}
                          className={`${style['article-item']} ${style['insight-article-btn']}`}
                          onClick={() => history.push(`/editor?type=article&id=${item.id}`)}
                        >
                          <div className={style['article-itemRow']}>
                            <span
                              className={`${style['rank-badge']} ${
                                idx < 3 ? style['rank-badge-top'] : style['rank-badge-neutral']
                              }`}
                              style={
                                idx < 3
                                  ? { background: palette.chartColors.primary[0] }
                                  : undefined
                              }
                            >
                              {idx + 1}
                            </span>
                            <div className={style['article-itemBody']}>
                              <div className={style['article-title']}>
                                {item.title || `文章 #${item.id}`}
                                {item.contentFormat === 'html' ? (
                                  <Tag style={{ marginLeft: 8 }} color="geekblue">
                                    HTML 作品
                                  </Tag>
                                ) : null}
                              </div>
                              <div className={style['article-meta']}>
                                <span className={style['meta-item']}>
                                  总表态 {item.reactionCount}
                                </span>
                                <span className={style['meta-item']}>
                                  👍 {item.breakdown?.like ?? 0} · 🔥 {item.breakdown?.fire ?? 0} · 💡{' '}
                                  {item.breakdown?.idea ?? 0} · 🎉 {item.breakdown?.celebrate ?? 0}
                                </span>
                                <span className={style['meta-item']}>
                                  累计阅读 {item.viewer ?? 0}
                                </span>
                              </div>
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无文章互动记录" />
                  )}
                </div>

                <div>
                  <h3 className={style['trend-title']}>累计阅读榜</h3>
                  {Array.isArray(insights.topViewedArticles) &&
                  insights.topViewedArticles.length > 0 ? (
                    <div className={style['article-list-modern']}>
                      {insights.topViewedArticles.map((item, idx) => (
                        <button
                          key={item.id}
                          type="button"
                          data-testid={`insight-top-viewed-${item.id}`}
                          className={`${style['article-item']} ${style['insight-article-btn']}`}
                          onClick={() => history.push(`/editor?type=article&id=${item.id}`)}
                        >
                          <div className={style['article-itemRow']}>
                            <span
                              className={`${style['rank-badge']} ${style['rank-badge-neutral']}`}
                            >
                              {idx + 1}
                            </span>
                            <div className={style['article-itemBody']}>
                              <div className={style['article-title']}>
                                {item.title || `文章 #${item.id}`}
                                {item.contentFormat === 'html' ? (
                                  <Tag style={{ marginLeft: 8 }} color="geekblue">
                                    HTML 作品
                                  </Tag>
                                ) : null}
                              </div>
                              <div className={style['article-meta']}>
                                <span className={style['meta-item']}>
                                  累计阅读 {item.viewer ?? 0}
                                </span>
                                <span className={style['meta-item']}>
                                  累计访客 {item.visited ?? 0}
                                </span>
                              </div>
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无阅读数据" />
                  )}
                </div>
              </div>
            </section>
          ) : null}
        </div>
      </Spin>
    </div>
  );
};

export default OverView;
