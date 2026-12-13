import HelpTip from '@/components/HelpTip';
import { getMindMapById, updateMindMap } from '@/services/van-blog/api';
import useAdminResponsive from '@/services/van-blog/useAdminResponsive';
import {
  AimOutlined,
  ArrowLeftOutlined,
  CopyOutlined,
  DownloadOutlined,
  DownOutlined,
  FileMarkdownOutlined,
  FileTextOutlined,
  FullscreenOutlined,
  RedoOutlined,
  SaveOutlined,
  UndoOutlined,
  UploadOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from '@ant-design/icons';
import { PageContainer } from '@ant-design/pro-layout';
import { history } from '@umijs/max';
import {
  Button,
  Card,
  Dropdown,
  Input,
  Modal,
  Segmented,
  Space,
  Spin,
  Tag,
  Tooltip,
  message,
} from 'antd';
import type { MenuProps } from 'antd';
import copy from 'copy-to-clipboard';
import MindElixir, { DOWN, LEFT, RIGHT, SIDE } from 'mind-elixir';
import { zh_CN } from 'mind-elixir/i18n';
import 'mind-elixir/style.css';
import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './editor.less';
import {
  applyImportedMindMapToInstance,
  applyThemeToMindElixirInstance,
  buildAdminMindElixirTheme,
  exportMindMapToMarkdown,
  parseMindMapContent,
  sanitizeExportFilename,
  serializeMindMapContent,
  type MindMapDirection,
} from './mindElixirData';
import type { MindElixirData } from 'mind-elixir';

interface MindMapRecord {
  _id: string;
  title: string;
  description?: string;
  content?: string;
  author?: string;
  viewer?: number;
  updatedAt?: string;
}

const DIRECTION_OPTIONS: Array<{ label: string; value: MindMapDirection }> = [
  { label: '双向', value: SIDE },
  { label: '向右', value: RIGHT },
  { label: '向左', value: LEFT },
  { label: '向下', value: DOWN },
];

// Keep per-record write serialization across navigation/remount cycles so reopened edits never race older in-flight writes.
const recordWriteQueues = new Map<string, Promise<void>>();

const readDocumentIsDark = (): boolean => {
  if (typeof document === 'undefined') {
    return false;
  }
  return (
    document.documentElement.classList.contains('dark') ||
    Boolean(document.body?.classList.contains('dark'))
  );
};

const triggerFileDownload = (content: string, mimeType: string, filename: string) => {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
};

export default function MindMapEditor() {
  const { mobile } = useAdminResponsive();
  const [searchQuery, setSearchQuery] = useState(() =>
    typeof window !== 'undefined' ? history?.location?.search || window.location.search : '',
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [updatingInfo, setUpdatingInfo] = useState(false);
  const [mindMapData, setMindMapData] = useState<MindMapRecord | null>(null);
  const [initialMapData, setInitialMapData] = useState<MindElixirData | null>(null);
  const [mapVersion, setMapVersion] = useState(0);
  const [direction, setDirection] = useState<MindMapDirection>(SIDE);
  const [scalePercent, setScalePercent] = useState(100);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [isDark, setIsDark] = useState<boolean>(readDocumentIsDark);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [showEditModal, setShowEditModal] = useState(false);

  const currentMindMapId = useMemo(() => {
    const params = new URLSearchParams(searchQuery);
    return params.get('id');
  }, [searchQuery]);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const mindRef = useRef<MindElixir | null>(null);
  const savingRef = useRef(false);
  const updatingInfoRef = useRef(false);
  const isDarkRef = useRef(isDark);
  const titleRef = useRef(title);
  const descriptionRef = useRef(description);
  const mindMapDataRef = useRef<MindMapRecord | null>(mindMapData);
  const currentMindMapIdRef = useRef<string | null>(currentMindMapId);
  const writeEpochRef = useRef({
    cancelled: false,
    saveInFlightCount: 0,
  });
  const lastSavedContentRef = useRef('');
  const preserveUnsavedOnInitRef = useRef(false);
  const showEditModalRef = useRef(showEditModal);
  const saveHandlerRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    currentMindMapIdRef.current = currentMindMapId;
  }, [currentMindMapId]);

  useEffect(() => {
    const unlisten = history?.listen?.(({ location: nextLocation }) => {
      setSearchQuery(nextLocation?.search || '');
    });
    return () => {
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    isDarkRef.current = isDark;
  }, [isDark]);

  useEffect(() => {
    titleRef.current = title;
  }, [title]);

  useEffect(() => {
    descriptionRef.current = description;
  }, [description]);

  useEffect(() => {
    mindMapDataRef.current = mindMapData;
  }, [mindMapData]);

  useEffect(() => {
    showEditModalRef.current = showEditModal;
  }, [showEditModal]);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
      return;
    }

    const syncThemeFromDocument = () => {
      const nextIsDark = readDocumentIsDark();
      setIsDark((prev) => (prev === nextIsDark ? prev : nextIsDark));
    };

    syncThemeFromDocument();
    const observer = new MutationObserver(syncThemeFromDocument);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });
    if (document.body) {
      observer.observe(document.body, {
        attributes: true,
        attributeFilter: ['class', 'data-theme'],
      });
    }

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!mindRef.current) {
      return;
    }
    applyThemeToMindElixirInstance(mindRef.current, buildAdminMindElixirTheme(isDark));
  }, [isDark]);

  useEffect(() => {
    let cancelled = false;
    writeEpochRef.current.cancelled = true;
    writeEpochRef.current = {
      cancelled: false,
      saveInFlightCount: 0,
    };
    savingRef.current = false;
    updatingInfoRef.current = false;
    setSaving(false);
    setUpdatingInfo(false);
    lastSavedContentRef.current = '';

    const loadRecord = async () => {
      if (!currentMindMapId) {
        message.error('缺少思维导图ID');
        history.push('/mindmap');
        return;
      }

      setLoading(true);
      try {
        const { data } = await getMindMapById(currentMindMapId);
        if (cancelled) {
          return;
        }

        const parsed = parseMindMapContent(data?.content, data?.title);
        preserveUnsavedOnInitRef.current = parsed.wasReset;
        if (parsed.wasReset) {
          message.info('检测到旧版或异常数据，已自动重置为新版画布，编辑后请保存');
        }

        setMindMapData(data);
        mindMapDataRef.current = data;
        setTitle(data?.title || '');
        setDescription(data?.description || '');
        setDirection((parsed.data.direction as MindMapDirection) ?? SIDE);
        setHasUnsavedChanges(parsed.wasReset);
        setInitialMapData(parsed.data);
        setMapVersion((prev) => prev + 1);
      } catch {
        if (!cancelled) {
          message.error('加载思维导图数据失败');
          history.push('/mindmap');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    const epoch = writeEpochRef.current;
    loadRecord();

    return () => {
      cancelled = true;
      epoch.cancelled = true;
    };
  }, [currentMindMapId]);

  const readCurrentMindData = useCallback((): MindElixirData | null => {
    const activeInputBox = canvasRef.current?.querySelector('#input-box');
    // Commit any active inline node text before reading the serialized graph.
    if (activeInputBox instanceof HTMLElement) {
      activeInputBox.blur();
    }

    if (mindRef.current) {
      return mindRef.current.getData();
    }
    return initialMapData;
  }, [initialMapData]);

  const syncDirtyAndHistoryState = useCallback((mind: MindElixir) => {
    setCanUndo(Boolean(mind.historyStack?.canUndo));
    setCanRedo(Boolean(mind.historyStack?.canRedo));
    try {
      const currentSerialized = serializeMindMapContent(mind.getData());
      if (lastSavedContentRef.current) {
        setHasUnsavedChanges(currentSerialized !== lastSavedContentRef.current);
      }
    } catch {
      setHasUnsavedChanges(true);
    }
  }, []);

  useEffect(() => {
    if (loading || !initialMapData || !canvasRef.current) {
      return;
    }

    const host = canvasRef.current;
    host.innerHTML = '';

    let disposed = false;
    const mind = new MindElixir({
      el: host,
      direction: initialMapData.direction ?? SIDE,
      editable: true,
      contextMenu: { locale: zh_CN },
      toolBar: false,
      keypress: true,
      allowUndo: true,
      newTopicName: '新节点',
      theme: buildAdminMindElixirTheme(isDarkRef.current),
    });

    const handleOperation = (op: { name?: string; silent?: boolean }) => {
      if (op?.name === 'beginEdit' || op?.silent) {
        return;
      }
      syncDirtyAndHistoryState(mind);
    };

    const handleDirectionChange = (nextDir: number) => {
      if (nextDir === LEFT || nextDir === RIGHT || nextDir === SIDE || nextDir === DOWN) {
        setDirection(nextDir);
      }
      syncDirtyAndHistoryState(mind);
    };

    const handleScale = (nextScale: number) => {
      if (Number.isFinite(nextScale) && nextScale > 0) {
        setScalePercent(Math.round(nextScale * 100));
      }
    };

    mind.bus.addListener('operation', handleOperation);
    mind.bus.addListener('changeDirection', handleDirectionChange);
    mind.bus.addListener('scale', handleScale);

    let unsubscribeHistory: (() => void) | undefined;

    void mind
      .init({
        ...initialMapData,
        theme: buildAdminMindElixirTheme(isDarkRef.current),
      })
      .then((initError) => {
        if (disposed) {
          return;
        }
        if (initError) {
          console.error('Failed to initialize mind map canvas:', initError);
          message.error('初始化思维导图画布失败');
          return;
        }

        mindRef.current = mind;
        mind.toCenter();
        if (host.clientWidth > 0 && host.clientWidth < 640) {
          mind.scaleFit();
        }
        setScalePercent(Math.round((mind.scaleVal || 1) * 100));

        if (!preserveUnsavedOnInitRef.current) {
          lastSavedContentRef.current = serializeMindMapContent(mind.getData());
          setHasUnsavedChanges(false);
        } else {
          lastSavedContentRef.current = '';
          setHasUnsavedChanges(true);
        }

        setCanUndo(Boolean(mind.historyStack?.canUndo));
        setCanRedo(Boolean(mind.historyStack?.canRedo));
        unsubscribeHistory = mind.historyStack?.subscribe(() => {
          syncDirtyAndHistoryState(mind);
        });
      })
      .catch((error) => {
        if (disposed) {
          return;
        }
        console.error('Failed to initialize mind map canvas:', error);
        message.error('初始化思维导图画布失败');
      });

    return () => {
      disposed = true;
      unsubscribeHistory?.();
      mind.bus.removeListener('operation', handleOperation);
      mind.bus.removeListener('changeDirection', handleDirectionChange);
      mind.bus.removeListener('scale', handleScale);
      mind.destroy();
      if (mindRef.current === mind) {
        mindRef.current = null;
      }
      host.innerHTML = '';
    };
  }, [initialMapData, loading, mapVersion, syncDirtyAndHistoryState]);

  const recomputeDirtyFromSavedBaseline = useCallback((mind: MindElixir | null) => {
    const isInlineEditing = Boolean(canvasRef.current?.querySelector('#input-box'));
    const baseline = lastSavedContentRef.current;
    if (!baseline) {
      setHasUnsavedChanges(preserveUnsavedOnInitRef.current || isInlineEditing);
      return;
    }
    try {
      const liveSnapshot = mind ? serializeMindMapContent(mind.getData()) : baseline;
      setHasUnsavedChanges(isInlineEditing || liveSnapshot !== baseline);
    } catch {
      setHasUnsavedChanges(true);
    }
  }, []);

  const handleSave = useCallback(async () => {
    if (!currentMindMapId) {
      message.error('缺少思维导图ID');
      return;
    }

    if (savingRef.current) {
      return;
    }

    // Commit any active inline node text immediately when save is triggered.
    const initialData = readCurrentMindData();
    if (!initialData) {
      message.error('无法获取思维导图数据');
      return;
    }

    const epoch = writeEpochRef.current;
    const targetId = currentMindMapId;
    const targetMind = mindRef.current;
    const prevQueue = recordWriteQueues.get(targetId) ?? Promise.resolve();

    epoch.saveInFlightCount += 1;
    savingRef.current = true;
    setSaving(true);

    let queuedSave!: Promise<void>;
    queuedSave = prevQueue
      .catch(() => {})
      .then(async () => {
        if (epoch.cancelled || currentMindMapIdRef.current !== targetId) {
          return;
        }

        const latestData = readCurrentMindData();
        if (!latestData) {
          message.error('无法获取思维导图数据');
          return;
        }

        const serialized = serializeMindMapContent(latestData);
        const currentTitle =
          mindMapDataRef.current?.title || titleRef.current.trim() || '未命名思维导图';
        const currentDescription =
          mindMapDataRef.current?.description !== undefined
            ? mindMapDataRef.current.description
            : descriptionRef.current.trim();

        await updateMindMap(targetId, {
          title: currentTitle,
          description: currentDescription,
          content: serialized,
        });

        if (
          epoch.cancelled ||
          currentMindMapIdRef.current !== targetId ||
          mindRef.current !== targetMind
        ) {
          return;
        }

        lastSavedContentRef.current = serialized;
        preserveUnsavedOnInitRef.current = false;

        const updatedRecord: MindMapRecord = {
          ...(mindMapDataRef.current || { _id: targetId, title: currentTitle }),
          title: currentTitle,
          description: currentDescription,
          content: serialized,
        };
        setMindMapData(updatedRecord);
        mindMapDataRef.current = updatedRecord;
        recomputeDirtyFromSavedBaseline(targetMind);

        message.success('保存成功');
      })
      .catch((error) => {
        if (
          !epoch.cancelled &&
          currentMindMapIdRef.current === targetId &&
          mindRef.current === targetMind
        ) {
          recomputeDirtyFromSavedBaseline(targetMind);
          const errorMsg = error instanceof Error ? error.message : '未知错误';
          message.error(`保存失败: ${errorMsg}`);
        }
      })
      .finally(() => {
        if (recordWriteQueues.get(targetId) === queuedSave) {
          recordWriteQueues.delete(targetId);
        }
        epoch.saveInFlightCount = Math.max(0, epoch.saveInFlightCount - 1);
        if (!epoch.cancelled && epoch.saveInFlightCount === 0) {
          savingRef.current = false;
          setSaving(false);
        }
      });

    recordWriteQueues.set(targetId, queuedSave);
    await queuedSave;
  }, [currentMindMapId, readCurrentMindData, recomputeDirtyFromSavedBaseline]);

  useEffect(() => {
    saveHandlerRef.current = handleSave;
  }, [handleSave]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (showEditModalRef.current || event.altKey) {
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        event.stopPropagation();
        void saveHandlerRef.current();
      }
    };

    // Capture phase is required because mind-elixir calls stopPropagation() on #input-box keydowns.
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, []);

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedChanges) {
        return;
      }
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [hasUnsavedChanges]);

  const handleBack = () => {
    if (!hasUnsavedChanges) {
      history.push('/mindmap');
      return;
    }

    Modal.confirm({
      title: '放弃未保存的修改？',
      content: '当前画布有尚未保存到服务器的更改，返回列表后这些修改将会丢失。',
      okText: '放弃修改',
      okButtonProps: { danger: true },
      cancelText: '继续编辑',
      onOk: () => {
        history.push('/mindmap');
      },
    });
  };

  const handleDirectionChange = (nextDirection: MindMapDirection) => {
    const mind = mindRef.current;
    if (!mind) {
      return;
    }

    if (nextDirection === LEFT) {
      mind.initLeft();
    } else if (nextDirection === RIGHT) {
      mind.initRight();
    } else if (nextDirection === DOWN) {
      mind.initDown();
    } else {
      mind.initSide();
    }

    setDirection(nextDirection);
    mind.toCenter();
    syncDirtyAndHistoryState(mind);
  };

  const handleZoomStep = (delta: number) => {
    const mind = mindRef.current;
    if (!mind) {
      return;
    }
    const nextScale = Math.min(2.5, Math.max(0.4, Number((mind.scaleVal + delta).toFixed(2))));
    mind.scale(nextScale);
    setScalePercent(Math.round(nextScale * 100));
  };

  const handleScaleFit = () => {
    const mind = mindRef.current;
    if (!mind) {
      return;
    }
    if (!mind.container?.offsetWidth || !mind.container?.offsetHeight) {
      return;
    }
    mind.scaleFit();
    setScalePercent(Math.round((mind.scaleVal || 1) * 100));
  };

  const handleCenter = () => {
    const mind = mindRef.current;
    if (!mind) {
      return;
    }
    mind.toCenter();
  };

  const handleImportJsonFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }

    try {
      const text = await file.text();
      const parsed = parseMindMapContent(text, titleRef.current);
      if (parsed.wasReset || !text.trim()) {
        message.error('文件格式无效，请选择有效的新版思维导图 JSON 文件');
        return;
      }

      const mind = mindRef.current;
      if (mind) {
        const nextDirection = applyImportedMindMapToInstance(
          mind,
          parsed.data,
          buildAdminMindElixirTheme(isDarkRef.current),
        );
        setDirection(nextDirection);
        setHasUnsavedChanges(true);
        setCanUndo(Boolean(mind.historyStack?.canUndo));
        setCanRedo(Boolean(mind.historyStack?.canRedo));
      } else {
        setDirection((parsed.data.direction as MindMapDirection) ?? SIDE);
        setInitialMapData(parsed.data);
        setMapVersion((prev) => prev + 1);
      }

      message.success('已导入 JSON 数据，请记得保存');
    } catch {
      message.error('读取 JSON 文件失败');
    }
  };

  const exportMenuItems: MenuProps['items'] = [
    {
      key: 'export-md',
      icon: <FileMarkdownOutlined />,
      label: '导出 Markdown (.md)',
      onClick: () => {
        const currentData = readCurrentMindData();
        if (!currentData) {
          message.error('无法获取思维导图数据');
          return;
        }
        const markdown = exportMindMapToMarkdown(currentData);
        const filename = sanitizeExportFilename(titleRef.current || mindMapData?.title || 'mindmap', 'md');
        triggerFileDownload(markdown, 'text/markdown;charset=utf-8', filename);
        message.success('已导出 Markdown');
      },
    },
    {
      key: 'copy-md',
      icon: <CopyOutlined />,
      label: '复制 Markdown 大纲',
      onClick: async () => {
        const currentData = readCurrentMindData();
        if (!currentData) {
          message.error('无法获取思维导图数据');
          return;
        }
        const markdown = exportMindMapToMarkdown(currentData);
        let copied = false;
        if (navigator.clipboard?.writeText) {
          try {
            await navigator.clipboard.writeText(markdown);
            copied = true;
          } catch {
            copied = false;
          }
        }
        if (!copied) {
          copied = copy(markdown);
        }
        if (copied) {
          message.success('已复制 Markdown 大纲');
        } else {
          message.error('复制失败，请检查剪贴板权限');
        }
      },
    },
    {
      key: 'export-json',
      icon: <FileTextOutlined />,
      label: '导出 JSON (.json)',
      onClick: () => {
        const currentData = readCurrentMindData();
        if (!currentData) {
          message.error('无法获取思维导图数据');
          return;
        }
        const compactJson = serializeMindMapContent(currentData);
        const prettyJson = JSON.stringify(JSON.parse(compactJson), null, 2);
        const filename = sanitizeExportFilename(titleRef.current || mindMapData?.title || 'mindmap', 'json');
        triggerFileDownload(`${prettyJson}\n`, 'application/json;charset=utf-8', filename);
        message.success('已导出 JSON');
      },
    },
    { type: 'divider' },
    {
      key: 'import-json',
      icon: <UploadOutlined />,
      label: '导入 JSON (.json)',
      onClick: () => {
        importInputRef.current?.click();
      },
    },
  ];

  const handleUpdateInfo = async () => {
    if (!currentMindMapId) {
      message.error('缺少思维导图ID');
      return;
    }

    if (updatingInfoRef.current) {
      return;
    }

    const submittedTitle = title.trim();
    const submittedDescription = description.trim();
    if (!submittedTitle) {
      message.error('标题不能为空');
      return;
    }

    const epoch = writeEpochRef.current;
    const targetId = currentMindMapId;
    const targetMind = mindRef.current;
    const prevQueue = recordWriteQueues.get(targetId) ?? Promise.resolve();

    updatingInfoRef.current = true;
    setUpdatingInfo(true);

    let queuedUpdate!: Promise<void>;
    queuedUpdate = prevQueue
      .catch(() => {})
      .then(async () => {
        if (epoch.cancelled || currentMindMapIdRef.current !== targetId) {
          return;
        }

        const currentData = readCurrentMindData();
        const serialized = currentData
          ? serializeMindMapContent(currentData)
          : mindMapDataRef.current?.content || '';

        await updateMindMap(targetId, {
          title: submittedTitle,
          description: submittedDescription,
          content: serialized,
        });

        if (
          epoch.cancelled ||
          currentMindMapIdRef.current !== targetId ||
          mindRef.current !== targetMind
        ) {
          return;
        }

        const updatedRecord: MindMapRecord = {
          ...(mindMapDataRef.current || { _id: targetId, title: submittedTitle }),
          title: submittedTitle,
          description: submittedDescription,
          content: serialized,
        };
        setMindMapData(updatedRecord);
        mindMapDataRef.current = updatedRecord;
        if (serialized) {
          lastSavedContentRef.current = serialized;
          preserveUnsavedOnInitRef.current = false;
        }
        recomputeDirtyFromSavedBaseline(targetMind);

        message.success('更新成功');
        setShowEditModal(false);
      })
      .catch(() => {
        if (
          !epoch.cancelled &&
          currentMindMapIdRef.current === targetId &&
          mindRef.current === targetMind
        ) {
          recomputeDirtyFromSavedBaseline(targetMind);
          message.error('更新失败');
        }
      })
      .finally(() => {
        if (recordWriteQueues.get(targetId) === queuedUpdate) {
          recordWriteQueues.delete(targetId);
        }
        if (!epoch.cancelled) {
          updatingInfoRef.current = false;
          setUpdatingInfo(false);
        }
      });

    recordWriteQueues.set(targetId, queuedUpdate);
    await queuedUpdate;
  };

  const currentTitleLabel = mindMapData?.title || '加载中...';

  const shortcutHelpContent = (
    <ul className="admin-help-list">
      <li>Tab：插入子节点</li>
      <li>Enter：插入同级节点</li>
      <li>双击节点或 F2：编辑节点文本</li>
      <li>Delete / Backspace：删除选中节点</li>
      <li>Ctrl/Cmd + Z / Y：撤销 / 重做</li>
      <li>Ctrl/Cmd + S：保存到服务器</li>
      <li>滚轮或双指缩放，拖拽空白处平移画布；右键节点可连接或添加摘要</li>
    </ul>
  );

  return (
    <PageContainer
      title={
        mobile ? false : (
          <Space>
            <Button icon={<ArrowLeftOutlined />} onClick={handleBack}>
              返回
            </Button>
            <span>{currentTitleLabel}</span>
            {!loading &&
              (hasUnsavedChanges ? (
                <Tag color="warning">未保存</Tag>
              ) : (
                <Tag color="default">已保存</Tag>
              ))}
          </Space>
        )
      }
      extra={
        mobile ? null : (
          <Space>
            <Button onClick={() => setShowEditModal(true)}>编辑信息</Button>
            <Button
              type="primary"
              icon={<SaveOutlined />}
              loading={saving}
              onClick={handleSave}
              title="保存到数据库 (Ctrl+S)"
            >
              保存 (Ctrl+S)
            </Button>
          </Space>
        )
      }
      className={
        mobile ? 'mindmap-editor-page editor-full t-0 mindmap-editor-page-mobile' : 'mindmap-editor-page'
      }
    >
      <div
        className={
          mobile ? 'mindmap-editor-layout mindmap-editor-layout-mobile' : 'mindmap-editor-layout'
        }
      >
        {mobile ? (
          <Card className="admin-mobile-toolbar-card admin-mobile-hero-card mindmap-editor-mobile-toolbar">
            <Space direction="vertical" style={{ width: '100%' }} size="middle">
              <div className="admin-mobile-toolbar-head">
                <div>
                  <div className="admin-mobile-toolbar-title">{currentTitleLabel}</div>
                  <div className="admin-mobile-toolbar-subtitle">
                    画布优先占据主要视口，保存和信息编辑集中在上方操作区。
                  </div>
                </div>
                <div className="admin-mobile-toolbar-badge">
                  {hasUnsavedChanges ? '未保存' : '思维导图'}
                </div>
              </div>
              <div className="admin-mobile-action-grid mindmap-editor-mobile-action-grid">
                <Button icon={<ArrowLeftOutlined />} onClick={handleBack}>
                  返回列表
                </Button>
                <Button onClick={() => setShowEditModal(true)}>编辑信息</Button>
                <Button
                  className="mindmap-editor-mobile-save"
                  type="primary"
                  icon={<SaveOutlined />}
                  loading={saving}
                  onClick={handleSave}
                >
                  保存
                </Button>
              </div>
            </Space>
          </Card>
        ) : null}

        <Card
          className="mindmap-editor-card"
          styles={{
            body: {
              padding: 0,
              display: 'flex',
              flexDirection: 'column',
              height: '100%',
              minHeight: 0,
            },
          }}
        >
          <div className="mindmap-editor-toolbar">
            <div className="mindmap-editor-toolbar-group">
              <Segmented
                size="small"
                value={direction}
                options={DIRECTION_OPTIONS}
                disabled={loading}
                onChange={(val) => handleDirectionChange(val as MindMapDirection)}
              />
              <Space size={4}>
                <Tooltip title="撤销 (Ctrl+Z)">
                  <Button
                    size="small"
                    icon={<UndoOutlined />}
                    disabled={loading || !canUndo}
                    onClick={() => mindRef.current?.undo()}
                    aria-label="撤销"
                  />
                </Tooltip>
                <Tooltip title="重做 (Ctrl+Y)">
                  <Button
                    size="small"
                    icon={<RedoOutlined />}
                    disabled={loading || !canRedo}
                    onClick={() => mindRef.current?.redo()}
                    aria-label="重做"
                  />
                </Tooltip>
              </Space>
              <Space size={4}>
                <Tooltip title="缩小">
                  <Button
                    size="small"
                    icon={<ZoomOutOutlined />}
                    disabled={loading}
                    onClick={() => handleZoomStep(-0.15)}
                    aria-label="缩小"
                  />
                </Tooltip>
                <span className="mindmap-editor-scale-label">{scalePercent}%</span>
                <Tooltip title="放大">
                  <Button
                    size="small"
                    icon={<ZoomInOutlined />}
                    disabled={loading}
                    onClick={() => handleZoomStep(0.15)}
                    aria-label="放大"
                  />
                </Tooltip>
                <Tooltip title="适应画布">
                  <Button
                    size="small"
                    icon={<FullscreenOutlined />}
                    disabled={loading}
                    onClick={handleScaleFit}
                  >
                    适应
                  </Button>
                </Tooltip>
                <Tooltip title="居中显示">
                  <Button
                    size="small"
                    icon={<AimOutlined />}
                    disabled={loading}
                    onClick={handleCenter}
                  >
                    居中
                  </Button>
                </Tooltip>
              </Space>
            </div>

            <div className="mindmap-editor-toolbar-group">
              <Dropdown menu={{ items: exportMenuItems }} trigger={['click']} disabled={loading}>
                <Button size="small" icon={<DownloadOutlined />}>
                  导出 / 导入 <DownOutlined />
                </Button>
              </Dropdown>
              <HelpTip title="快捷键说明" content={shortcutHelpContent} />
            </div>
          </div>

          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={handleImportJsonFile}
          />

          <div className="mindmap-canvas-wrapper">
            {loading ? (
              <div key="mindmap-loading" className="mindmap-loading-state">
                <Spin size="large" />
                <span className="mindmap-loading-text">加载中...</span>
              </div>
            ) : (
              <div
                key={`mindmap-canvas-${currentMindMapId || 'empty'}-${mapVersion}`}
                ref={canvasRef}
                className="mindmap-canvas-host"
                data-testid="mindmap-canvas-host"
              />
            )}
          </div>
        </Card>
      </div>

      <Modal
        title="编辑思维导图信息"
        open={showEditModal}
        confirmLoading={updatingInfo}
        onOk={handleUpdateInfo}
        onCancel={() => {
          setShowEditModal(false);
          setTitle(mindMapData?.title || '');
          setDescription(mindMapData?.description || '');
        }}
        okText="确定"
        cancelText="取消"
      >
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <div>
            <div style={{ marginBottom: 8 }}>标题 *</div>
            <Input
              placeholder="请输入思维导图标题"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={100}
            />
          </div>
          <div>
            <div style={{ marginBottom: 8 }}>描述</div>
            <Input.TextArea
              placeholder="请输入思维导图描述（可选）"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={4}
              maxLength={500}
            />
          </div>
        </Space>
      </Modal>
    </PageContainer>
  );
}
