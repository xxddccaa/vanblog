import { Spin, Empty } from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getWelcomeData } from '@/services/van-blog/api';
import style from '../index.less';
import NumSelect from '@/components/NumSelect';
import { Pie, Column, Rose } from '@ant-design/plots';
import { useNum } from '@/services/van-blog/useNum';
import {
  FileTextOutlined,
  EditOutlined,
  FolderOutlined,
  TagsOutlined,
  PieChartOutlined,
  BarChartOutlined,
  StarOutlined,
} from '@ant-design/icons';
import { getWelcomeAxisStyle, getWelcomeLegendStyle, useWelcomeThemePalette } from '../theme';

const ArticleTab = ({ compact = false }) => {
  const [data, setData] = useState();
  const [loading, setLoading] = useState(true);
  const [num, setNum] = useNum(5);
  const palette = useWelcomeThemePalette();

  const fetchData = useCallback(async () => {
    const { data: res } = await getWelcomeData('article', 5, 5, num);
    setData(res);
  }, [num]);

  useEffect(() => {
    setLoading(true);
    fetchData().finally(() => {
      setLoading(false);
    });
  }, [fetchData]);

  const creativeAnalytics = useMemo(
    () => ({
      avgWordsPerArticle: data?.articleNum > 0 ? Math.round((data?.wordNum || 0) / data.articleNum) : 0,
      articlesPerCategory:
        data?.categoryNum > 0 ? Math.round((data?.articleNum || 0) / data?.categoryNum) : 0,
    }),
    [data?.articleNum, data?.categoryNum, data?.wordNum],
  );

  const chartColors = palette.chartColors.series;

  const compactCategoryData = useMemo(() => {
    const raw = (data?.categoryPieData || []).filter((item) => item.value > 0);
    if (!compact || raw.length <= 5) {
      return raw;
    }

    const sorted = [...raw].sort((a, b) => b.value - a.value);
    const top = sorted.slice(0, 5);
    const restValue = sorted.slice(5).reduce((sum, item) => sum + item.value, 0);

    return restValue > 0 ? [...top, { type: '其他', value: restValue }] : top;
  }, [compact, data?.categoryPieData]);

  const pieConfig = useMemo(
    () => ({
      data: compact ? compactCategoryData : data?.categoryPieData || [],
      angleField: 'value',
      colorField: 'type',
      radius: 0.82,
      innerRadius: 0.62,
      label: false,
      legend: compact
        ? false
        : getWelcomeLegendStyle(palette, {
            position: 'bottom',
            flipPage: false,
          }),
      color: chartColors,
      interactions: compact
        ? []
        : [
            { type: 'element-selected' },
            { type: 'element-active' },
            { type: 'pie-statistic-active' },
          ],
      statistic: {
        title: {
          style: {
            whiteSpace: 'pre-wrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            fill: palette.textSecondary,
          },
          content: '分类分布',
        },
        content: {
          style: {
            whiteSpace: 'pre-wrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            fontSize: compact ? '20px' : '24px',
            fontWeight: 'bold',
            color: palette.statisticText,
          },
          content: `${data?.categoryNum || 0}个`,
        },
      },
    }),
    [chartColors, compact, compactCategoryData, data?.categoryNum, data?.categoryPieData, palette],
  );

  const columnConfig = useMemo(
    () => ({
      data: data?.columnData || [],
      xField: 'type',
      yField: 'value',
      label: {
        position: 'top',
        style: {
          fill: palette.chartLabel,
          fontSize: 12,
          fontWeight: 'bold',
        },
      },
      color: ({ type }) => {
        const index = (data?.columnData || []).findIndex((item) => item.type === type);
        return chartColors[index % chartColors.length];
      },
      columnStyle: {
        radius: [4, 4, 0, 0],
      },
      xAxis: {
        ...getWelcomeAxisStyle(palette),
        label: {
          ...getWelcomeAxisStyle(palette).label,
          autoHide: true,
          autoRotate: false,
        },
      },
      yAxis: getWelcomeAxisStyle(palette, true),
      meta: {
        type: { alias: '标签名' },
        value: { alias: '文章数量' },
      },
    }),
    [chartColors, data?.columnData, palette],
  );

  const roseConfig = useMemo(
    () => ({
      data: data?.categoryPieData || [],
      xField: 'type',
      yField: 'value',
      seriesField: 'type',
      radius: 0.9,
      legend: getWelcomeLegendStyle(palette, { position: 'bottom' }),
      label: {
        offset: palette.isDark ? 12 : -15,
        style: {
          fontSize: 12,
          fontWeight: 'bold',
          fill: palette.roseLabel,
        },
      },
      labelLine: palette.isDark
        ? {
            style: {
              stroke: palette.chartGrid,
            },
          }
        : undefined,
      color: chartColors,
    }),
    [chartColors, data?.categoryPieData, palette],
  );

  const kpiItems = [
    {
      icon: <FileTextOutlined />,
      value: data?.articleNum || 0,
      label: '文章总数',
      trend: `平均 ${creativeAnalytics.avgWordsPerArticle} 字/篇`,
    },
    {
      icon: <EditOutlined />,
      value: data?.wordNum || 0,
      label: '总字数',
    },
    {
      icon: <FolderOutlined />,
      value: data?.categoryNum || 0,
      label: '分类数',
      trend: `平均 ${creativeAnalytics.articlesPerCategory} 篇/分类`,
    },
    {
      icon: <TagsOutlined />,
      value: data?.tagNum || 0,
      label: '标签数',
    },
  ];

  const renderPanel = ({ title, icon, extra, children, note }) => (
    <section className={style['chart-container']}>
      <div className={style['chart-header']}>
        <div className={style['chart-title']}>
          {icon}
          <span>{title}</span>
        </div>
        {extra ? <div className={style['chart-extra']}>{extra}</div> : null}
      </div>
      {children}
      {note ? <div className={style['section-note']}>{note}</div> : null}
    </section>
  );

  const renderEmptyChart = (description) => (
    <div className={style['chart-empty']}>
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={description} />
    </div>
  );

  const renderTagList = (items) => {
    if (!items.length) {
      return renderEmptyChart('暂无标签排行数据');
    }

    return (
      <div className={style['article-list-modern']}>
        {items.map((item, index) => (
          <div key={`${item.type}-${index}`} className={style['article-item']}>
            <div className={style['article-itemRow']}>
              <div
                className={`${style['rank-badge']} ${
                  index < 3 ? style['rank-badge-top'] : style['rank-badge-neutral']
                }`}
                style={
                  index < 3 ? { background: chartColors[index % chartColors.length] } : undefined
                }
              >
                {index + 1}
              </div>
              <div className={style['article-itemBody']}>
                <div className={style['article-title']}>{item.type}</div>
                <div className={style['article-meta']}>
                  <span className={style['meta-item']}>{item.value} 篇文章</span>
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  };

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

          {compact ? (
            <>
              <div className={style['section-grid-2']}>
                {renderPanel({
                  title: '分类分布',
                  icon: <PieChartOutlined className={style['chart-icon']} />,
                  children:
                    compactCategoryData.length > 0 ? (
                      <>
                        <Pie {...pieConfig} height={250} />
                        <div className={style['distribution-legend']}>
                          {compactCategoryData.map((item, index) => (
                            <div key={item.type} className={style['distribution-item']}>
                              <span
                                className={style['distribution-swatch']}
                                style={{ background: chartColors[index % chartColors.length] }}
                              />
                              <div className={style['distribution-content']}>
                                <div className={style['distribution-name']}>{item.type}</div>
                                <div className={style['distribution-value']}>{item.value} 篇</div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </>
                    ) : (
                      renderEmptyChart('暂无分类分布数据')
                    ),
                  note:
                    compactCategoryData.length > 5
                      ? '仅展示前 5 个分类，其余分类已合并为“其他”。'
                      : '保留主分类环形图，并在下方给出紧凑图例。',
                })}
                {renderPanel({
                  title: '标签文章排行',
                  icon: <BarChartOutlined className={style['chart-icon']} />,
                  extra: <NumSelect d="条" value={num} setValue={setNum} />,
                  children: renderTagList((data?.columnData || []).slice(0, num)),
                })}
              </div>
            </>
          ) : (
            <>
              <div className={style['section-grid-2']}>
                {renderPanel({
                  title: '分类分布环形图',
                  icon: <PieChartOutlined className={style['chart-icon']} />,
                  children:
                    (data?.categoryPieData || []).length > 0 ? (
                      <Pie {...pieConfig} height={320} />
                    ) : (
                      renderEmptyChart('暂无分类分布数据')
                    ),
                })}
                {renderPanel({
                  title: '标签文章数 TOP 排行',
                  icon: <BarChartOutlined className={style['chart-icon']} />,
                  extra: <NumSelect d="条" value={num} setValue={setNum} />,
                  children:
                    (data?.columnData || []).length > 0 ? (
                      <Column {...columnConfig} height={320} />
                    ) : (
                      renderEmptyChart('暂无标签排行数据')
                    ),
                })}
              </div>

              {(data?.categoryPieData || []).length > 0
                ? renderPanel({
                    title: '分类文章数玫瑰图',
                    icon: <StarOutlined className={style['chart-icon']} />,
                    children: <Rose {...roseConfig} height={400} />,
                    note: '以玫瑰图形式展示各分类的文章分布情况。',
                  })
                : null}
            </>
          )}
        </div>
      </Spin>
    </div>
  );
};

export default ArticleTab;
