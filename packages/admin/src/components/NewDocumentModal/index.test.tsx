import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const createDocumentMock = vi.fn();

vi.mock('@/services/van-blog/api', () => ({
  createDocument: (...args: unknown[]) => createDocumentMock(...args),
}));

let NewDocumentModal: React.ComponentType<any>;

beforeAll(async () => {
  NewDocumentModal = (await import('./index')).default;
}, 60000);

describe('NewDocumentModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createDocumentMock.mockResolvedValue({
      data: { id: 101, type: 'library', title: 'Handbook' },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('validates required title and creates a library record on submit', async () => {
    const onFinish = vi.fn();
    render(<NewDocumentModal type="library" onFinish={onFinish} buttonText="新建文档库" />);

    fireEvent.click(screen.getByRole('button', { name: '新建文档库' }));
    expect(await screen.findByPlaceholderText('请输入文档库名称')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /确\s*认/ }));
    expect(await screen.findByText('请输入文档库名称')).toBeTruthy();
    expect(createDocumentMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByPlaceholderText('请输入文档库名称'), {
      target: { value: 'Engineering Docs' },
    });
    fireEvent.change(screen.getByPlaceholderText('请输入文档库描述'), {
      target: { value: 'Core architecture notes' },
    });

    fireEvent.click(screen.getByRole('button', { name: /确\s*认/ }));

    await waitFor(() => {
      expect(createDocumentMock).toHaveBeenCalledWith({
        title: 'Engineering Docs',
        content: 'Core architecture notes',
        type: 'library',
        parent_id: null,
        library_id: null,
      });
    });
    await waitFor(() => {
      expect(onFinish).toHaveBeenCalledWith({ id: 101, type: 'library', title: 'Handbook' });
    });
  });

  it('supports custom triggers and creates a document bound to the preset library', async () => {
    createDocumentMock.mockResolvedValue({
      data: { id: 202, type: 'document', title: 'Runbook', library_id: 9 },
    });
    const onTriggerClick = vi.fn();
    const onFinish = vi.fn();

    render(
      <NewDocumentModal
        type="document"
        libraries={[{ id: 9, title: 'Ops Library' }]}
        libraryId={9}
        parentId={12}
        trigger={
          <button type="button" onClick={onTriggerClick}>
            触发创建
          </button>
        }
        onFinish={onFinish}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '触发创建' }));
    expect(onTriggerClick).toHaveBeenCalledTimes(1);

    const titleInput = await screen.findByPlaceholderText('请输入文档标题');
    fireEvent.change(titleInput, { target: { value: 'Runbook' } });

    fireEvent.click(screen.getByRole('button', { name: /确\s*认/ }));

    await waitFor(() => {
      expect(createDocumentMock).toHaveBeenCalledWith({
        title: 'Runbook',
        content: '',
        type: 'document',
        parent_id: 12,
        library_id: 9,
      });
    });
    await waitFor(() => {
      expect(onFinish).toHaveBeenCalledWith({
        id: 202,
        type: 'document',
        title: 'Runbook',
        library_id: 9,
      });
    });
  });

  it('submits the form when triggered directly via form submit (Enter key flow)', async () => {
    const onFinish = vi.fn();
    render(<NewDocumentModal type="library" onFinish={onFinish} buttonText="新建文档库" />);

    fireEvent.click(screen.getByRole('button', { name: '新建文档库' }));
    const titleInput = await screen.findByPlaceholderText('请输入文档库名称');
    fireEvent.change(titleInput, { target: { value: 'Keyboard Docs' } });

    const form = titleInput.closest('form') as HTMLFormElement;
    expect(form).toBeTruthy();
    fireEvent.submit(form);

    await waitFor(() => {
      expect(createDocumentMock).toHaveBeenCalledWith({
        title: 'Keyboard Docs',
        content: '',
        type: 'library',
        parent_id: null,
        library_id: null,
      });
    });
    await waitFor(() => {
      expect(onFinish).toHaveBeenCalledWith({ id: 101, type: 'library', title: 'Handbook' });
    });
  });

  it('prevents closing the modal while createDocument is in flight and closes once resolved', async () => {
    let resolveCreate!: (value: any) => void;
    createDocumentMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        }),
    );

    const onFinish = vi.fn();
    render(<NewDocumentModal type="library" onFinish={onFinish} buttonText="新建文档库" />);

    fireEvent.click(screen.getByRole('button', { name: '新建文档库' }));
    const titleInput = await screen.findByPlaceholderText('请输入文档库名称');
    fireEvent.change(titleInput, { target: { value: 'In Flight Library' } });
    fireEvent.click(screen.getByRole('button', { name: /确\s*认/ }));

    await waitFor(() => {
      expect(createDocumentMock).toHaveBeenCalledTimes(1);
    });

    const cancelButton = screen.getByRole('button', { name: /取\s*消/ }) as HTMLButtonElement;
    expect(cancelButton.disabled).toBe(true);
    expect(document.querySelector('.ant-modal-close')).toBeNull();

    // Pressing Escape while submitting must keep the modal open.
    fireEvent.keyDown(document.querySelector('.ant-modal') as HTMLElement, {
      key: 'Escape',
      code: 'Escape',
      keyCode: 27,
    });
    expect(screen.getByPlaceholderText('请输入文档库名称')).toBeTruthy();

    resolveCreate({ data: { id: 303, type: 'library', title: 'In Flight Library' } });

    await waitFor(() => {
      expect(onFinish).toHaveBeenCalledWith({
        id: 303,
        type: 'library',
        title: 'In Flight Library',
      });
    });
    await waitFor(() => {
      const modal = document.querySelector('.ant-modal');
      const modalWrap = document.querySelector('.ant-modal-wrap') as HTMLElement | null;
      const isClosed =
        !modal ||
        modal.className.includes('ant-zoom-leave') ||
        modalWrap?.style.display === 'none';
      expect(isClosed).toBe(true);
      expect((screen.getByPlaceholderText('请输入文档库名称') as HTMLInputElement).value).toBe('');
    });
  });
});
