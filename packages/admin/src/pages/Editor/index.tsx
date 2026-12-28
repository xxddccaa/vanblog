import MarkdownEditor from '@/components/MarkdownEditor';
import HtmlArticleEditor from '@/components/HtmlArticleEditor';
import ArticleRevisionsDrawer from '@/components/ArticleRevisionsDrawer';
import EditorProfileModal from '@/components/EditorProfileModal';
import PublishDraftModal from '@/components/PublishDraftModal';
import Tags from '@/components/Tags';
import UpdateModal from '@/components/UpdateModal';
import { SaveTip } from '@/components/SaveTip';
import {
  deleteArticle,
  deleteDraft,
  getAbout,
  getArticleById,
  getDraftById,
  updateAbout,
  updateArticle,
  updateDraft,
  getMomentById,
  updateMoment,
  createMoment,
  getDocumentById,
  getSiteInfo,
  updateAdminThemeConfig,
  updateDocument,
  deleteDocument,
} from '@/services/van-blog/api';
import { getPathname } from '@/services/van-blog/getPathname';
import { parseMarkdownFile, parseObjToMarkdown } from '@/services/van-blog/parseMarkdownFile';
import { applyThemeToDocument, getInitTheme } from '@/services/van-blog/theme';
import {
  bumpAdminThemeRuntimeVersion,
  cancelQueuedAdminThemeWrites,
  enqueueAdminThemeWrite,
  getAdminThemeSyncVersions,
  normalizeAdminThemeConfig,
  readStoredAdminThemeConfig,
} from '@/utils/adminTheme';
import { useCacheState } from './useCacheState';
import { type EditorContentFormat, useEditorDraftCache } from './useEditorDraftCache';
import { useEditorHotkeys } from './useEditorHotkeys';
import { useUnsavedGuard } from './useUnsavedGuard';
import { DownOutlined } from '@ant-design/icons';
import { PageContainer } from '@ant-design/pro-layout';
import {
  Button,
  Dropdown,
  Input,
  Menu,
  message,
  Modal,
  Segmented,
  Space,
  Tag,
  Upload,
} from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { history, useLocation, useModel } from '@umijs/max';
import dayjs from 'dayjs';

interface EditorConfig {
  afterSave?: 'stay' | 'goBack';
  useLocalCache?: 'open' | 'close';
  sourceHover?: 'open' | 'close';
}

interface FetchDataOptions {
  noMessage?: boolean;
  ignoreCache?: boolean;
  preserveUnsavedContent?: boolean;
  preserveIfEditedSince?: {
    content: string;
    contentFormat: EditorContentFormat;
  };
}

interface ConflictInfo {
  remoteUpdatedAt: string | null;
  message: string;
}

type EditorPreviewMode = ReturnType<typeof normalizeAdminThemeConfig>['editor']['previewMode'];

const TYPE_LABEL_MAP: Record<string, string> = {
  article: '文章',
  draft: '草稿',
  about: '关于',
  moment: '动态',
  document: '文档',
};

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function EditorPage() {
  const location = useLocation();
  const { initialState, setInitialState } = (useModel('@@initialState') as any) || {};
  const remotePreviewMode = normalizeAdminThemeConfig(
    initialState?.adminThemeConfig ?? readStoredAdminThemeConfig(),
  ).editor.previewMode;
  const [previewMode, setPreviewMode] = useState(remotePreviewMode);
  const prevRemotePreviewModeRef = useRef(remotePreviewMode);
  const setInitialStateRef = useRef(setInitialState);
  const themeRef = useRef(initialState?.theme || getInitTheme());
  const ownerTokenRef = useRef(Symbol('editor-preview'));
  const editorMountedRef = useRef(true);

  useEffect(() => {
    setInitialStateRef.current = setInitialState;
  }, [setInitialState]);

  useEffect(() => {
    themeRef.current = initialState?.theme || getInitTheme();
  }, [initialState?.theme]);

  useEffect(() => {
    editorMountedRef.current = true;
    const ownerToken = ownerTokenRef.current;
    return () => {
      editorMountedRef.current = false;
      cancelQueuedAdminThemeWrites(ownerToken);
    };
  }, []);

  useEffect(() => {
    if (remotePreviewMode !== prevRemotePreviewModeRef.current) {
      prevRemotePreviewModeRef.current = remotePreviewMode;
      setPreviewMode(remotePreviewMode);
    }
  }, [remotePreviewMode]);

  const handlePreviewModeChange = useCallback(
    (nextMode: EditorPreviewMode) => {
      setPreviewMode(nextMode);
      const currentTheme = initialState?.theme || getInitTheme();
      const baseConfig = normalizeAdminThemeConfig(
        initialState?.adminThemeConfig ?? readStoredAdminThemeConfig(),
      );
      const nextAdminTheme = normalizeAdminThemeConfig({
        ...baseConfig,
        editor: {
          ...baseConfig.editor,
          previewMode: nextMode,
        },
      });
      const runtimeVersion = bumpAdminThemeRuntimeVersion();
      const persistedVersion = getAdminThemeSyncVersions().persistedVersion;
      applyThemeToDocument(currentTheme, nextAdminTheme, { persist: false });
      setInitialStateRef.current?.((state: any) => ({
        ...state,
        adminThemeConfig: nextAdminTheme,
        adminThemeSavedConfig: state?.adminThemeSavedConfig ?? readStoredAdminThemeConfig(),
        adminThemeSyncMeta: {
          source: 'editor',
          persisted: false,
          savedBaselineUpdated: false,
          runtimeVersion,
          persistedVersion,
        },
      }));

      void enqueueAdminThemeWrite({
        ownerToken: ownerTokenRef.current,
        targetRuntimeVersion: runtimeVersion,
        supersedeOnNewerRuntime: true,
        shouldExecute: () => editorMountedRef.current,
        execute: () => updateAdminThemeConfig(nextAdminTheme),
        extractPersistedPayload: (res: any) =>
          res?.statusCode === 200 && res?.data ? normalizeAdminThemeConfig(res.data) : null,
        onCommittedSync: ({
          persisted,
          runtimeVersion: nextRv,
          persistedVersion: nextPv,
          hasNewerRuntime,
        }) => {
          if (!hasNewerRuntime && editorMountedRef.current) {
            applyThemeToDocument(themeRef.current, persisted, { persist: true });
            setInitialStateRef.current?.((state: any) => ({
              ...state,
              adminThemeConfig: persisted,
              adminThemeSavedConfig: persisted,
              adminThemeSyncMeta: {
                source: 'editor',
                persisted: true,
                savedBaselineUpdated: true,
                runtimeVersion: nextRv,
                persistedVersion: nextPv,
              },
            }));
          } else {
            // Advance persisted baseline even when a newer preview exists or its subsequent write fails.
            setInitialStateRef.current?.((state: any) => ({
              ...state,
              adminThemeSavedConfig: persisted,
              adminThemeSyncMeta: {
                source: 'editor',
                persisted: false,
                savedBaselineUpdated: true,
                runtimeVersion: nextRv,
                persistedVersion: nextPv,
              },
            }));
          }
        },
      });
    },
    [initialState?.adminThemeConfig, initialState?.theme],
  );

  const [value, setValue] = useState('');
  const [contentFormat, setContentFormat] = useState<EditorContentFormat>('markdown');
  const [currObj, setCurrObj] = useState<Record<string, any>>({});
  const [savedSnapshot, setSavedSnapshot] = useState<{
    content: string;
    contentFormat: EditorContentFormat;
  }>({ content: '', contentFormat: 'markdown' });
  const [conflictInfo, setConflictInfo] = useState<ConflictInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [siteInfo, setSiteInfo] = useState<Record<string, any> | null>(null);
  const fetchSeqRef = useRef(0);
  const isSavingRef = useRef(false);
  const pendingRedirectPreserveRef = useRef<{
    cacheKey: string;
    content: string;
    contentFormat: EditorContentFormat;
  } | null>(null);
  const [editorConfig, setEditorConfig] = useCacheState(
    { afterSave: 'stay', useLocalCache: 'open', sourceHover: 'open' },
    'editorConfig',
  ) as [EditorConfig, (next: EditorConfig) => void];

  const valueRef = useRef(value);
  const contentFormatRef = useRef<EditorContentFormat>(contentFormat);
  useEffect(() => {
    valueRef.current = value;
  }, [value]);
  useEffect(() => {
    contentFormatRef.current = contentFormat;
  }, [contentFormat]);

  const searchParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const type = searchParams.get('type') || 'article';
  const id = searchParams.get('id');
  const supportsHtmlFormat = type === 'article' || type === 'draft';
  const cacheKey = useMemo(() => `${type}-${id || '0'}`, [type, id]);
  const activeTargetKeyRef = useRef(cacheKey);
  const saveTargetSeqRef = useRef(0);

  useEffect(() => {
    activeTargetKeyRef.current = cacheKey;
    saveTargetSeqRef.current += 1;
    // Release the save lock when switching records so the newly opened document can save immediately.
    isSavingRef.current = false;
    setSaving(false);
    setConflictInfo(null);
  }, [cacheKey]);

  const normalizeContentFormat = useCallback(
    (fmt?: string): EditorContentFormat => (supportsHtmlFormat && fmt === 'html' ? 'html' : 'markdown'),
    [supportsHtmlFormat],
  );

  const {
    resolveCachedDraft,
    scheduleDraftCache,
    persistDraftCacheNow,
    flushDraftCache,
    clearDraftCache,
    invalidateDraftCacheKey,
  } = useEditorDraftCache({
    cacheKey,
    enabled: editorConfig?.useLocalCache === 'open',
    supportsHtmlFormat,
    normalizeContentFormat,
  });

  const isDirty = useMemo(() => {
    if (loading) {
      return false;
    }
    if (value !== savedSnapshot.content) {
      return true;
    }
    if (supportsHtmlFormat && contentFormat !== savedSnapshot.contentFormat) {
      return true;
    }
    return false;
  }, [
    contentFormat,
    loading,
    savedSnapshot.content,
    savedSnapshot.contentFormat,
    supportsHtmlFormat,
    value,
  ]);

  const { allowNavigation } = useUnsavedGuard({
    isDirty,
    onBeforeUnload: flushDraftCache,
    guardKey: cacheKey,
  });

  const ensureSuccess = useCallback((result: any, fallbackMessage: string) => {
    if (result?.statusCode !== 200) {
      throw new Error(result?.message || fallbackMessage || '保存失败');
    }
    return result?.data;
  }, []);

  const fetchData = useCallback(
    async (optionsOrNoMessage?: boolean | FetchDataOptions) => {
      const options: FetchDataOptions =
        typeof optionsOrNoMessage === 'boolean'
          ? { noMessage: optionsOrNoMessage }
          : optionsOrNoMessage || {};
      const {
        noMessage = false,
        ignoreCache = false,
        preserveIfEditedSince,
      } = options;
      const redirectPreserve =
        pendingRedirectPreserveRef.current?.cacheKey === cacheKey
          ? pendingRedirectPreserveRef.current
          : null;
      if (redirectPreserve) {
        pendingRedirectPreserveRef.current = null;
      }
      const preserveUnsavedContent = Boolean(options.preserveUnsavedContent || redirectPreserve);

      const requestSeq = ++fetchSeqRef.current;
      setLoading(true);
      try {
        const applyLoadedRecord = (
          data: Record<string, any> | null | undefined,
          nextTitle: string,
          allowHtmlFormat: boolean,
        ) => {
          const serverContent = data?.content || '';
          const serverFormat: EditorContentFormat = allowHtmlFormat
            ? normalizeContentFormat(data?.contentFormat)
            : 'markdown';

          setSavedSnapshot({ content: serverContent, contentFormat: serverFormat });
          document.title = nextTitle;
          setCurrObj(data || {});

          // Re-check live refs after the fetch settles so edits typed mid-refresh are never overwritten.
          const editedDuringRefresh =
            Boolean(preserveIfEditedSince) &&
            (valueRef.current !== preserveIfEditedSince!.content ||
              (allowHtmlFormat &&
                contentFormatRef.current !== preserveIfEditedSince!.contentFormat));

          if (preserveUnsavedContent || editedDuringRefresh) {
            // Preserve in-memory unsaved edits after metadata updates using a real timestamp rather than +24h.
            persistDraftCacheNow(valueRef.current, contentFormatRef.current);
            return;
          }

          const cached = ignoreCache ? null : resolveCachedDraft(data);
          if (cached) {
            const nextFormat = allowHtmlFormat ? cached.contentFormat : 'markdown';
            valueRef.current = cached.content;
            contentFormatRef.current = nextFormat;
            setValue(cached.content);
            setContentFormat(nextFormat);
            if (!noMessage) {
              message.success('从缓存中恢复状态！');
            }
          } else {
            valueRef.current = serverContent;
            contentFormatRef.current = serverFormat;
            setValue(serverContent);
            setContentFormat(serverFormat);
          }
        };

        if (type === 'about') {
          const { data } = await getAbout();
          if (!editorMountedRef.current || requestSeq !== fetchSeqRef.current) {
            return;
          }
          applyLoadedRecord(data, '关于 - VanBlog 编辑器', false);
        } else if (type === 'article' && id) {
          const { data } = await getArticleById(id);
          if (!editorMountedRef.current || requestSeq !== fetchSeqRef.current) {
            return;
          }
          applyLoadedRecord(data, `${data?.title || ''} - VanBlog 编辑器`, true);
        } else if (type === 'draft' && id) {
          const { data } = await getDraftById(id);
          if (!editorMountedRef.current || requestSeq !== fetchSeqRef.current) {
            return;
          }
          applyLoadedRecord(data, `${data?.title || ''} - VanBlog 编辑器`, true);
        } else if (type === 'moment') {
          if (id) {
            const { data } = await getMomentById(id);
            if (!editorMountedRef.current || requestSeq !== fetchSeqRef.current) {
              return;
            }
            applyLoadedRecord(data, '编辑动态 - VanBlog 编辑器', false);
          } else {
            setSavedSnapshot({ content: '', contentFormat: 'markdown' });
            valueRef.current = '';
            contentFormatRef.current = 'markdown';
            setContentFormat('markdown');
            setValue('');
            setCurrObj({});
            document.title = '创建动态 - VanBlog 编辑器';
          }
        } else if (type === 'document' && id) {
          const { data } = await getDocumentById(id);
          if (!editorMountedRef.current || requestSeq !== fetchSeqRef.current) {
            return;
          }
          applyLoadedRecord(data, `${data?.title || ''} - VanBlog 编辑器`, false);
        }
      } finally {
        if (editorMountedRef.current && requestSeq === fetchSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [cacheKey, id, normalizeContentFormat, persistDraftCacheNow, resolveCachedDraft, type],
  );

  const fetchDataRef = useRef(fetchData);
  fetchDataRef.current = fetchData;

  useEffect(() => {
    void fetchDataRef.current();
  }, [type, id]);

  useEffect(() => {
    const fetchSiteInfo = async () => {
      try {
        const { data } = await getSiteInfo();
        setSiteInfo(data || null);
      } catch (error) {
        console.error('Failed to fetch site theme info:', error);
      }
    };

    void fetchSiteInfo();
  }, []);

  const saveFn = useCallback(
    async (options?: { forceOverwrite?: boolean }) => {
      if (isSavingRef.current) {
        return;
      }
      const forceOverwrite = Boolean(options?.forceOverwrite);
      const submittedValue = valueRef.current;
      const submittedFormat = contentFormatRef.current;
      const saveTargetKey = cacheKey;
      const saveSeq = ++saveTargetSeqRef.current;
      const isSameTarget = () =>
        editorMountedRef.current &&
        activeTargetKeyRef.current === saveTargetKey &&
        saveTargetSeqRef.current === saveSeq;
      const hasEditsSinceSubmit = () =>
        valueRef.current !== submittedValue ||
        (supportsHtmlFormat && contentFormatRef.current !== submittedFormat);
      const syncAfterSave = async () => {
        if (!isSameTarget()) {
          return true;
        }
        const editedBeforeRefresh = hasEditsSinceSubmit();
        if (editedBeforeRefresh) {
          // Keep edits typed while the save request was in flight instead of overwriting them with the older response.
          persistDraftCacheNow(valueRef.current, contentFormatRef.current);
          await fetchData({ noMessage: true, ignoreCache: true, preserveUnsavedContent: true });
          return true;
        }
        await fetchData({
          noMessage: true,
          ignoreCache: true,
          preserveIfEditedSince: {
            content: submittedValue,
            contentFormat: submittedFormat,
          },
        });
        if (!isSameTarget()) {
          return true;
        }
        if (hasEditsSinceSubmit()) {
          persistDraftCacheNow(valueRef.current, contentFormatRef.current);
          return true;
        }
        clearDraftCache();
        return false;
      };

      isSavingRef.current = true;
      setSaving(true);
      setLoading(true);
      try {
        let hasNewEdits = false;
        if (type === 'article') {
          const payload: Record<string, any> = {
            content: submittedValue,
            contentFormat: submittedFormat,
          };
          if (!forceOverwrite && currObj?.updatedAt) {
            payload.expectedUpdatedAt = currObj.updatedAt;
          }
          const res = await updateArticle(currObj?.id, payload);
          if (!isSameTarget()) {
            return;
          }
          if (res?.statusCode === 409) {
            setConflictInfo({
              remoteUpdatedAt: res?.data?.updatedAt ? String(res.data.updatedAt) : null,
              message: res?.message || '服务端文章已被其他设备或会话更新',
            });
            return;
          }
          ensureSuccess(res, '保存文章失败');
          hasNewEdits = await syncAfterSave();
          if (!isSameTarget()) {
            return;
          }
          message.success('保存成功！');
        } else if (type === 'draft') {
          const payload: Record<string, any> = {
            content: submittedValue,
            contentFormat: submittedFormat,
          };
          if (!forceOverwrite && currObj?.updatedAt) {
            payload.expectedUpdatedAt = currObj.updatedAt;
          }
          const res = await updateDraft(currObj?.id, payload);
          if (!isSameTarget()) {
            return;
          }
          if (res?.statusCode === 409) {
            setConflictInfo({
              remoteUpdatedAt: res?.data?.updatedAt ? String(res.data.updatedAt) : null,
              message: res?.message || '服务端草稿已被其他设备或会话更新',
            });
            return;
          }
          ensureSuccess(res, '保存草稿失败');
          hasNewEdits = await syncAfterSave();
          if (!isSameTarget()) {
            return;
          }
          message.success('保存成功！');
        } else if (type === 'about') {
          const res = await updateAbout({ content: submittedValue });
          if (!isSameTarget()) {
            return;
          }
          ensureSuccess(res, '保存关于页失败');
          hasNewEdits = await syncAfterSave();
          if (!isSameTarget()) {
            return;
          }
          message.success('保存成功！');
        } else if (type === 'moment') {
          if (currObj?.id) {
            const res = await updateMoment(currObj.id, { content: submittedValue });
            if (!isSameTarget()) {
              return;
            }
            ensureSuccess(res, '保存动态失败');
            hasNewEdits = await syncAfterSave();
            if (!isSameTarget()) {
              return;
            }
            message.success('保存成功！');
          } else {
            const res = await createMoment({ content: submittedValue });
            if (!isSameTarget()) {
              return;
            }
            const newMoment = ensureSuccess(res, '发布动态失败');
            hasNewEdits = valueRef.current !== submittedValue;
            if (hasNewEdits) {
              const latestContent = valueRef.current;
              const nextKey = `moment-${newMoment.id}`;
              // Invalidate moment-0 so cleanup flushes cannot resurrect an orphan entry during redirect.
              invalidateDraftCacheKey(cacheKey);
              persistDraftCacheNow(latestContent, 'markdown', nextKey);
              pendingRedirectPreserveRef.current = {
                cacheKey: nextKey,
                content: latestContent,
                contentFormat: 'markdown',
              };
            } else {
              invalidateDraftCacheKey(cacheKey);
            }
            setSavedSnapshot({ content: submittedValue, contentFormat: 'markdown' });
            message.success('发布成功！');
            setCurrObj(newMoment);
            allowNavigation();
            history.replace(`/editor?type=moment&id=${newMoment.id}`);
          }
        } else if (type === 'document') {
          const res = await updateDocument(currObj?.id, { content: submittedValue });
          if (!isSameTarget()) {
            return;
          }
          ensureSuccess(res, '保存文档失败');
          hasNewEdits = await syncAfterSave();
          if (!isSameTarget()) {
            return;
          }
          message.success('保存成功！');
        }
        if (isSameTarget() && !hasNewEdits && editorConfig?.afterSave === 'goBack') {
          allowNavigation();
          history.go(-1);
        }
      } catch (error: any) {
        if (isSameTarget()) {
          message.error(error?.message || '保存失败！');
        }
      } finally {
        if (isSameTarget()) {
          isSavingRef.current = false;
          setSaving(false);
          setLoading(false);
        }
      }
    },
    [
      allowNavigation,
      cacheKey,
      clearDraftCache,
      currObj?.id,
      currObj?.updatedAt,
      editorConfig?.afterSave,
      ensureSuccess,
      fetchData,
      invalidateDraftCacheKey,
      persistDraftCacheNow,
      supportsHtmlFormat,
      type,
    ],
  );

  const handleSave = useCallback(async () => {
    if (isSavingRef.current) {
      return;
    }
    if (window.location.hostname === 'blog-demo.mereith.com' && type !== 'draft') {
      Modal.info({
        title: type === 'moment' ? '确定删除这条动态吗？' : `确定删除 "${currObj.title}" 吗？`,
        content: '本来是可以的，但有个人在演示站首页放黄色信息，所以关了这个权限了。',
      });
      return;
    }

    if (type === 'moment') {
      Modal.confirm({
        title: currObj?.id ? '确定保存动态吗？' : '确定发布动态吗？',
        onOk: () => saveFn(),
      });
      return;
    }

    if (type === 'article' || type === 'draft' || type === 'document') {
      await saveFn();
      return;
    }

    Modal.confirm({
      title: `确定保存吗？${type === 'about' ? '' : '此文章还没设置标签呢'}`,
      onOk: () => saveFn(),
    });
  }, [currObj?.id, currObj?.title, saveFn, type]);

  useEditorHotkeys({
    onSave: handleSave,
  });

  const handleConflictOverwrite = useCallback(async () => {
    setConflictInfo(null);
    await saveFn({ forceOverwrite: true });
  }, [saveFn]);

  const handleConflictRefresh = useCallback(async () => {
    setConflictInfo(null);
    clearDraftCache();
    await fetchData({ noMessage: true, ignoreCache: true });
    message.info('已刷新加载服务端最新内容');
  }, [clearDraftCache, fetchData]);

  const handleContentFormatChange = useCallback(
    (nextFormat: string | number) => {
      const targetFormat = normalizeContentFormat(String(nextFormat));
      if (!supportsHtmlFormat || targetFormat === contentFormat) {
        return;
      }
      const applyFormat = (fmt: EditorContentFormat) => {
        contentFormatRef.current = fmt;
        setContentFormat(fmt);
        persistDraftCacheNow(valueRef.current, fmt);
      };
      if (contentFormat === 'html' && targetFormat === 'markdown' && String(value || '').trim()) {
        Modal.confirm({
          title: '确认切换为 Markdown 格式？',
          content:
            '当前单页 HTML 源码将完整保留在正文中，保存后将改按 Markdown 文档渲染，不再作为独立沙箱作品运行。',
          okText: '确认切换',
          cancelText: '取消',
          onOk: () => applyFormat('markdown'),
        });
        return;
      }
      applyFormat(targetFormat);
    },
    [contentFormat, normalizeContentFormat, persistDraftCacheNow, supportsHtmlFormat, value],
  );

  const handleExport = useCallback(async () => {
    if (supportsHtmlFormat && contentFormat === 'html') {
      const blob = new Blob([value || ''], { type: 'text/html;charset=utf-8' });
      triggerBlobDownload(blob, `${currObj?.title || 'page'}.html`);
      return;
    }
    const md = parseObjToMarkdown({ ...currObj, content: value });
    const blob = new Blob([md]);
    let filename = '';
    if (type === 'moment') {
      filename = `动态_${currObj?.id || 'new'}.md`;
    } else if (type === 'document') {
      filename = `文档_${currObj?.title || 'new'}.md`;
    } else {
      filename = `${currObj?.title || '关于'}.md`;
    }
    triggerBlobDownload(blob, filename);
  }, [contentFormat, currObj, supportsHtmlFormat, type, value]);

  const handleImport = useCallback(
    async (file: File) => {
      setLoading(true);
      try {
        const isHtmlMode = supportsHtmlFormat && contentFormat === 'html';
        const content = isHtmlMode ? await file.text() : (await parseMarkdownFile(file)).content;
        Modal.confirm({
          title: '确认内容',
          content: <Input.TextArea value={content} autoSize={{ maxRows: 10, minRows: 5 }} />,
          onOk: () => {
            valueRef.current = content;
            setValue(content);
            persistDraftCacheNow(content, contentFormat);
            message.success('导入成功！');
          },
        });
      } catch (err) {
        console.warn('[Editor] Failed to import file:', err);
        message.error('导入失败！请检查文件格式！');
      } finally {
        setLoading(false);
      }
      return false;
    },
    [contentFormat, persistDraftCacheNow, supportsHtmlFormat],
  );

  const actionMenu = (
    <Menu
      items={[
        type !== 'moment'
          ? {
              key: 'resetBtn',
              label: '重置',
              onClick: () => {
                clearDraftCache();
                const nextContent = currObj?.content || '';
                valueRef.current = nextContent;
                setValue(nextContent);
                if (supportsHtmlFormat) {
                  const nextFormat = normalizeContentFormat(currObj?.contentFormat);
                  contentFormatRef.current = nextFormat;
                  setContentFormat(nextFormat);
                }
                message.success('重置为初始值成功！');
              },
            }
          : null,
        type !== 'about' && type !== 'moment'
          ? {
              key: 'updateModalBtn',
              label: (
                <UpdateModal
                  onFinish={() => {
                    void fetchData({
                      noMessage: true,
                      ignoreCache: true,
                      preserveUnsavedContent: isDirty,
                    });
                  }}
                  type={type as 'article' | 'draft' | 'about' | 'document'}
                  currObj={currObj}
                  setLoading={setLoading}
                />
              ),
            }
          : null,
        type === 'draft'
          ? {
              key: 'publishBtn',
              label: (
                <PublishDraftModal
                  title={currObj?.title}
                  key="publishModal1"
                  id={currObj?.id}
                  draft={currObj}
                  trigger={<a key={'publishBtn' + currObj?.id}>发布草稿</a>}
                  onBeforePublish={async () => {
                    if (!currObj?.id || isSavingRef.current) {
                      return false;
                    }
                    const submittedValue = valueRef.current;
                    const submittedFormat = normalizeContentFormat(contentFormatRef.current);
                    const saveTargetKey = cacheKey;
                    const saveSeq = ++saveTargetSeqRef.current;
                    const isSameTarget = () =>
                      editorMountedRef.current &&
                      activeTargetKeyRef.current === saveTargetKey &&
                      saveTargetSeqRef.current === saveSeq;

                    const payload: Record<string, any> = {
                      content: submittedValue,
                      contentFormat: submittedFormat,
                    };
                    if (currObj?.updatedAt) {
                      payload.expectedUpdatedAt = currObj.updatedAt;
                    }

                    isSavingRef.current = true;
                    setSaving(true);
                    try {
                      const res = await updateDraft(currObj.id, payload);
                      if (!isSameTarget()) {
                        return false;
                      }
                      if (res?.statusCode === 409) {
                        setConflictInfo({
                          remoteUpdatedAt: res?.data?.updatedAt ? String(res.data.updatedAt) : null,
                          message: res?.message || '服务端草稿已被其他设备或会话更新',
                        });
                        throw new Error('检测到版本冲突，请先处理冲突后再发布');
                      }
                      const updatedDraft = ensureSuccess(res, '保存草稿失败');
                      const hasNewEdits =
                        valueRef.current !== submittedValue ||
                        (supportsHtmlFormat && contentFormatRef.current !== submittedFormat);
                      if (hasNewEdits) {
                        persistDraftCacheNow(valueRef.current, contentFormatRef.current);
                      } else {
                        clearDraftCache();
                      }
                      setCurrObj((prev) =>
                        prev
                          ? {
                              ...prev,
                              ...(updatedDraft && typeof updatedDraft === 'object'
                                ? updatedDraft
                                : {}),
                              content: submittedValue,
                              contentFormat: submittedFormat,
                            }
                          : prev,
                      );
                      setSavedSnapshot({
                        content: submittedValue,
                        contentFormat: submittedFormat,
                      });
                      return true;
                    } finally {
                      if (isSameTarget()) {
                        isSavingRef.current = false;
                        setSaving(false);
                      }
                    }
                  }}
                  onFinish={(result: any) => {
                    if (result?.mode === 'schedule') {
                      void fetchData({
                        noMessage: true,
                        ignoreCache: true,
                        preserveUnsavedContent: isDirty,
                      });
                    } else {
                      allowNavigation();
                      history.push('/article');
                    }
                  }}
                />
              ),
            }
          : null,
        {
          key: 'importBtn',
          label: '导入内容',
          onClick: () => {
            const el = document.querySelector<HTMLElement>('#importBtn');
            if (el) {
              el.click();
            }
          },
        },
        {
          key: 'exportBtn',
          label: `导出${TYPE_LABEL_MAP[type]}`,
          onClick: handleExport,
        },
        type !== 'draft' && type !== 'document'
          ? {
              key: 'viewFE',
              label: '查看前台',
              onClick: () => {
                let url = '';
                if (type === 'article') {
                  if (currObj.hidden) {
                    Modal.confirm({
                      title: '此文章为隐藏文章！',
                      content: (
                        <div>
                          <p>
                            隐藏文章在未开启通过 URL 访问的情况下（默认关闭），会出现 404 页面！
                          </p>
                          <p>
                            您可以在{' '}
                            <a
                              onClick={() => {
                                history.push('/site/setting?subTab=layout');
                              }}
                            >
                              布局配置
                            </a>{' '}
                            中修改此项。
                          </p>
                        </div>
                      ),
                      onOk: () => {
                        window.open(`/post/${getPathname(currObj)}`, '_blank');
                        return true;
                      },
                      okText: '仍然访问',
                      cancelText: '返回',
                    });
                    return;
                  }
                  url = `/post/${getPathname(currObj)}`;
                } else if (type === 'moment') {
                  url = '/moment';
                } else {
                  url = '/about';
                }
                window.open(url, '_blank');
              },
            }
          : null,
        type !== 'about' && type !== 'moment'
          ? {
              key: 'deleteBtn',
              label: `删除${TYPE_LABEL_MAP[type]}`,
              onClick: () => {
                Modal.confirm({
                  title: `确定删除 “${currObj.title}” 吗？`,
                  onOk: async () => {
                    if (window.location.hostname === 'blog-demo.mereith.com' && type === 'article') {
                      if ([28, 29].includes(currObj.id)) {
                        message.warning('演示站禁止删除此文章！');
                        return false;
                      }
                    }
                    if (type === 'article') {
                      await deleteArticle(currObj.id);
                      clearDraftCache();
                      message.success('删除文章成功！返回列表页！');
                      allowNavigation();
                      history.push('/article');
                    } else if (type === 'draft') {
                      await deleteDraft(currObj.id);
                      clearDraftCache();
                      message.success('删除草稿成功！返回列表页！');
                      allowNavigation();
                      history.push('/draft');
                    } else if (type === 'document') {
                      await deleteDocument(currObj.id);
                      clearDraftCache();
                      message.success('删除文档成功！返回列表页！');
                      allowNavigation();
                      history.push('/document');
                    }
                  },
                });
              },
            }
          : null,
        {
          key: 'settingBtn',
          label: (
            <EditorProfileModal
              value={editorConfig}
              setValue={setEditorConfig}
              trigger={<a key="editerConfigBtn">偏好设置</a>}
            />
          ),
        },
        {
          key: 'clearCacheBtn',
          label: '清理缓存',
          onClick: () => {
            Modal.confirm({
              title: '清理实时保存缓存',
              content:
                '确定清理当前内容的实时保存缓存吗？清理后未保存的内容将会丢失，编辑器内容将重置为服务端返回的最新数据。',
              okText: '确认清理',
              cancelText: '返回',
              onOk: () => {
                clearDraftCache();
                const nextContent = currObj?.content || '';
                valueRef.current = nextContent;
                setValue(nextContent);
                if (supportsHtmlFormat) {
                  const nextFormat = normalizeContentFormat(currObj?.contentFormat);
                  contentFormatRef.current = nextFormat;
                  setContentFormat(nextFormat);
                }
                message.success('清除实时保存缓存成功！已重置为服务端返回数据');
              },
            });
          },
        },
        ['moment', 'draft', 'article', 'document'].includes(type)
          ? null
          : {
              key: 'helpBtn',
              label: '帮助文档',
              onClick: () => {
                window.open('https://vanblog.mereith.com/feature/basic/editor.html', '_blank');
              },
            },
      ]}
    />
  );

  return (
    <PageContainer
      className="editor-full"
      style={{ overflow: 'hidden' }}
      header={{
        title: (
          <Space>
            <span
              title={
                type === 'about'
                  ? '关于'
                  : type === 'moment'
                    ? currObj?.id
                      ? '编辑动态'
                      : '创建动态'
                    : currObj?.title
              }
            >
              {type === 'about'
                ? '关于'
                : type === 'moment'
                  ? currObj?.id
                    ? '编辑动态'
                    : '创建动态'
                  : currObj?.title}
            </span>
            {type !== 'about' && type !== 'moment' && type !== 'document' && (
              <>
                <Tag color="green">{TYPE_LABEL_MAP[type] || '-'}</Tag>
                {(Array.isArray(currObj?.categories) && currObj.categories.length
                  ? currObj.categories
                  : currObj?.category
                    ? [currObj.category]
                    : ['-']
                ).map((category: string) => (
                  <Tag color="blue" key={`category-${category}`}>
                    {category}
                  </Tag>
                ))}
                <Tags tags={currObj?.tags} />
                {type === 'draft' && currObj?.scheduledAt ? (
                  <Tag color={currObj?.scheduleError ? 'red' : 'purple'}>
                    定时发布: {dayjs(currObj.scheduledAt).format('YYYY-MM-DD HH:mm')}
                  </Tag>
                ) : null}
              </>
            )}
            {type === 'document' && <Tag color="green">{TYPE_LABEL_MAP[type] || '-'}</Tag>}
            {type === 'moment' && <Tag color="orange">{TYPE_LABEL_MAP[type] || '-'}</Tag>}
          </Space>
        ),
        extra: [
          ...(supportsHtmlFormat
            ? [
                <Segmented
                  key="contentFormatSwitch"
                  size="small"
                  data-testid="editor-content-format-switch"
                  value={contentFormat}
                  onChange={handleContentFormatChange}
                  options={[
                    { label: 'Markdown', value: 'markdown' },
                    { label: '单页 HTML', value: 'html' },
                  ]}
                />,
              ]
            : []),
          ...(supportsHtmlFormat && contentFormat === 'html'
            ? []
            : [
                <Segmented
                  key="previewModeSwitch"
                  size="small"
                  data-testid="editor-preview-mode-switch"
                  value={previewMode}
                  onChange={(nextMode) => handlePreviewModeChange(nextMode as EditorPreviewMode)}
                  options={[
                    { label: '跟随后台', value: 'follow-admin' },
                    { label: '专注纸感', value: 'writing-paper' },
                    { label: '前台实景', value: 'match-site' },
                  ]}
                />,
              ]),
          <Button
            key="extraSaveBtn"
            type="primary"
            loading={saving}
            disabled={saving}
            onClick={handleSave}
          >
            <SaveTip />
          </Button>,
          ...(type === 'article' && currObj?.id
            ? [
                <ArticleRevisionsDrawer
                  key="revisionsBtn"
                  articleId={currObj.id}
                  articleTitle={currObj.title}
                  currentContent={value}
                  trigger={<Button size="middle">历史版本</Button>}
                  onRestored={async (result: any) => {
                    clearDraftCache();
                    if (result?.article) {
                      const restoredFormat = normalizeContentFormat(result.article.contentFormat);
                      setCurrObj(result.article);
                      setValue(result.article.content || '');
                      setContentFormat(restoredFormat);
                      setSavedSnapshot({
                        content: result.article.content || '',
                        contentFormat: restoredFormat,
                      });
                    }
                    await fetchData({ noMessage: true, ignoreCache: true });
                  }}
                />,
              ]
            : []),
          <Button
            key="backBtn"
            onClick={() => {
              history.go(-1);
            }}
          >
            返回
          </Button>,
          <Dropdown key="moreAction" overlay={actionMenu} trigger={['click']}>
            <Button size="middle">
              操作
              <DownOutlined />
            </Button>
          </Dropdown>,
        ],
        breadcrumb: {},
      }}
      footer={null}
    >
      <div style={{ height: '100%' }}>
        <div style={{ height: '0' }}>
          <Upload
            showUploadList={false}
            multiple={false}
            accept={supportsHtmlFormat && contentFormat === 'html' ? '.html,.htm' : '.md'}
            beforeUpload={handleImport}
            style={{ display: 'none', height: 0 }}
          >
            <a key="importBtn" style={{ display: 'none' }} id="importBtn">
              导入内容
            </a>
          </Upload>
        </div>
        {supportsHtmlFormat && contentFormat === 'html' ? (
          <HtmlArticleEditor
            loading={loading}
            value={value}
            onChange={(val: string) => {
              valueRef.current = val;
              setValue(val);
              scheduleDraftCache(val, 'html');
            }}
          />
        ) : (
          <MarkdownEditor
            loading={loading}
            setLoading={setLoading}
            themeConfig={siteInfo}
            codeMaxLines={siteInfo?.codeMaxLines || 15}
            sourceHover={editorConfig?.sourceHover !== 'close'}
            previewMode={previewMode}
            value={value}
            onChange={(val: string) => {
              valueRef.current = val;
              setValue(val);
              scheduleDraftCache(val, 'markdown');
            }}
          />
        )}
      </div>
      <Modal
        open={Boolean(conflictInfo)}
        title="检测到版本冲突"
        onCancel={() => setConflictInfo(null)}
        footer={[
          <Button key="cancel" onClick={() => setConflictInfo(null)}>
            暂不处理
          </Button>,
          <Button key="refresh" onClick={handleConflictRefresh}>
            刷新服务端版本
          </Button>,
          <Button key="overwrite" type="primary" danger onClick={handleConflictOverwrite}>
            强制覆盖
          </Button>,
        ]}
      >
        <p>
          当前{TYPE_LABEL_MAP[type] || '内容'}已在其他设备或会话中被修改，直接保存会覆盖远端更新。
        </p>
        {conflictInfo?.remoteUpdatedAt ? (
          <p>
            服务端最新更新时间：
            {dayjs(conflictInfo.remoteUpdatedAt).format('YYYY-MM-DD HH:mm:ss')}
          </p>
        ) : null}
        <p>请选择“刷新服务端版本”加载最新内容，或选择“强制覆盖”使用当前内容覆盖服务端。</p>
      </Modal>
    </PageContainer>
  );
}
