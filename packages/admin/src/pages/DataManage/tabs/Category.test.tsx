import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = {
  getAllCategories: vi.fn(),
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
  deleteCategory: vi.fn(),
  updateCategoriesSort: vi.fn(),
  initializeCategoriesSort: vi.fn(),
};

vi.mock('@/services/van-blog/api', () => ({
  getAllCategories: (...args: unknown[]) => apiMocks.getAllCategories(...args),
  createCategory: (...args: unknown[]) => apiMocks.createCategory(...args),
  updateCategory: (...args: unknown[]) => apiMocks.updateCategory(...args),
  deleteCategory: (...args: unknown[]) => apiMocks.deleteCategory(...args),
  updateCategoriesSort: (...args: unknown[]) => apiMocks.updateCategoriesSort(...args),
  initializeCategoriesSort: (...args: unknown[]) => apiMocks.initializeCategoriesSort(...args),
}));

let CategoryTab: React.ComponentType;

beforeAll(async () => {
  CategoryTab = (await import('./Category')).default;
}, 60000);

describe('CategoryTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.getAllCategories.mockResolvedValue({
      data: [
        { name: 'Notes', sort: 1, private: false },
        { name: 'Engineering', sort: 0, private: true, password: 'secret' },
      ],
    });
    apiMocks.createCategory.mockResolvedValue({ statusCode: 200 });
    apiMocks.updateCategoriesSort.mockResolvedValue({ statusCode: 200 });
  });

  afterEach(() => {
    cleanup();
  });

  it('fetches categories once on mount and displays them in ascending sort order', async () => {
    render(<CategoryTab />);

    await waitFor(() => {
      expect(apiMocks.getAllCategories).toHaveBeenCalledTimes(1);
    });
    expect(apiMocks.getAllCategories).toHaveBeenCalledWith(true);

    const firstRow = await screen.findByText('Engineering');
    const secondRow = await screen.findByText('Notes');
    expect(
      firstRow.compareDocumentPosition(secondRow) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('creates a new category from the create modal and refreshes the list', async () => {
    render(<CategoryTab />);
    await screen.findByText('Engineering');

    fireEvent.click(screen.getByRole('button', { name: /新建分类/ }));
    const nameInput = await screen.findByPlaceholderText('请输入分类名称');
    fireEvent.change(nameInput, { target: { value: 'Architecture' } });

    fireEvent.click(screen.getByRole('button', { name: /确\s*认/ }));

    await waitFor(() => {
      expect(apiMocks.createCategory).toHaveBeenCalledWith({ name: 'Architecture' });
    });
    await waitFor(() => {
      expect(apiMocks.getAllCategories).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      const modal = document.querySelector('.ant-modal');
      const modalWrap = document.querySelector('.ant-modal-wrap') as HTMLElement | null;
      const isClosed =
        !modal ||
        modal.className.includes('ant-zoom-leave') ||
        modalWrap?.style.display === 'none';
      expect(isClosed).toBe(true);
    });
  });

  it('reorders categories via sort buttons and persists the updated order', async () => {
    render(<CategoryTab />);
    await screen.findByText('Notes');

    const moveUpButtons = screen.getAllByTitle('上移');
    expect((moveUpButtons[0] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(moveUpButtons[1]);

    await waitFor(() => {
      expect(apiMocks.updateCategoriesSort).toHaveBeenCalledWith([
        { name: 'Notes', sort: 0 },
        { name: 'Engineering', sort: 1 },
      ]);
    });
  });

  it('submits the create-category form directly (Enter key flow)', async () => {
    render(<CategoryTab />);
    await screen.findByText('Engineering');

    fireEvent.click(screen.getByRole('button', { name: /新建分类/ }));
    const nameInput = await screen.findByPlaceholderText('请输入分类名称');
    fireEvent.change(nameInput, { target: { value: 'Keyboard Category' } });

    const form = nameInput.closest('form') as HTMLFormElement;
    expect(form).toBeTruthy();
    fireEvent.submit(form);

    await waitFor(() => {
      expect(apiMocks.createCategory).toHaveBeenCalledWith({ name: 'Keyboard Category' });
    });
    await waitFor(() => {
      expect(apiMocks.getAllCategories).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      const modal = document.querySelector('.ant-modal');
      const modalWrap = document.querySelector('.ant-modal-wrap') as HTMLElement | null;
      const isClosed =
        !modal ||
        modal.className.includes('ant-zoom-leave') ||
        modalWrap?.style.display === 'none';
      expect(isClosed).toBe(true);
    });
  });

  it('disables closing the create-category modal while submission is in flight', async () => {
    let resolveCreate!: (value: any) => void;
    apiMocks.createCategory.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        }),
    );

    render(<CategoryTab />);
    await screen.findByText('Engineering');

    fireEvent.click(screen.getByRole('button', { name: /新建分类/ }));
    const nameInput = await screen.findByPlaceholderText('请输入分类名称');
    fireEvent.change(nameInput, { target: { value: 'Pending Category' } });
    fireEvent.click(screen.getByRole('button', { name: /确\s*认/ }));

    await waitFor(() => {
      expect(apiMocks.createCategory).toHaveBeenCalledTimes(1);
    });

    const cancelButton = screen.getByRole('button', { name: /取\s*消/ }) as HTMLButtonElement;
    expect(cancelButton.disabled).toBe(true);
    expect(document.querySelector('.ant-modal-close')).toBeNull();

    fireEvent.keyDown(document.querySelector('.ant-modal') as HTMLElement, {
      key: 'Escape',
      code: 'Escape',
      keyCode: 27,
    });
    expect(screen.getByPlaceholderText('请输入分类名称')).toBeTruthy();

    resolveCreate({ statusCode: 200 });

    await waitFor(() => {
      expect(apiMocks.getAllCategories).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      const modal = document.querySelector('.ant-modal');
      const modalWrap = document.querySelector('.ant-modal-wrap') as HTMLElement | null;
      const isClosed =
        !modal ||
        modal.className.includes('ant-zoom-leave') ||
        modalWrap?.style.display === 'none';
      expect(isClosed).toBe(true);
    });
  });
});
