import NumSelect from '@/components/NumSelect';
import { getWelcomeData } from '@/services/van-blog/api';
import { useNum } from '@/services/van-blog/useNum';
import { Area, Line } from '@ant-design/plots';
import { Empty, Segmented, Spin } from 'antd';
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
} from '@ant-design/icons';
import { history } from '@umijs/max';
import { useCallback, useEffect, useMemo, useState } from 'react';
import RecentComments from '../RecentComments';
import style from '../index.less';
import { useWelcomeThemePalette } from '../theme';

const OverView = ({ compact = false }) => {
  const [data, setData] = useState();
  const [loading, setLoading] = useState(true);
  const [num, setNum] = useNum(5);
  const [trendMode, setTrendMode] = useState('visited');
  const palette = useWelcomeThemePalette();

  const fetchData = useCallback(async () => {
    const { data: res } = await getWelcomeData('overview', num);
    setData(res);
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

  const renderPanel = ({ title, icon, extra, children }) => (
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
        </div>
      </Spin>
    </div>
  );
};

export default OverView;
