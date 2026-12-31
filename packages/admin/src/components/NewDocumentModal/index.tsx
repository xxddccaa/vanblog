import { createDocument } from '@/services/van-blog/api';
import { Button, Form, Input, Modal, Select } from 'antd';
import { cloneElement, isValidElement, useRef, useState } from 'react';

export default function NewDocumentModal(props) {
  const {
    onFinish,
    libraries = [],
    parentId,
    libraryId,
    type = 'document',
    trigger,
    buttonProps,
    buttonText,
  } = props;

  const isLibrary = type === 'library';
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [form] = Form.useForm();

  const openModal = () => {
    form.resetFields();
    if (!isLibrary) {
      form.setFieldsValue({ library_id: libraryId });
    }
    setOpen(true);
  };

  const resetAndClose = () => {
    setOpen(false);
    form.resetFields();
  };

  const handleCancel = () => {
    if (submittingRef.current) {
      return;
    }
    resetAndClose();
  };

  const handleFinish = async (values) => {
    if (submittingRef.current) {
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const createData = {
        title: values.title,
        content: values.content || '',
        type,
        parent_id: parentId || null,
        library_id: isLibrary ? null : values.library_id || libraryId || null,
      };

      const { data } = await createDocument(createData);
      if (onFinish) {
        await onFinish(data);
      }
      resetAndClose();
    } catch (error) {
      console.error('Create document failed:', error);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const triggerElement = trigger ? (
    isValidElement(trigger) ? (
      cloneElement(trigger as React.ReactElement<any>, {
        onClick: (event: any) => {
          (trigger.props as any)?.onClick?.(event);
          openModal();
        },
      })
    ) : (
      <span onClick={openModal}>{trigger}</span>
    )
  ) : (
    <Button
      key="button"
      type="primary"
      {...buttonProps}
      onClick={(event) => {
        buttonProps?.onClick?.(event);
        openModal();
      }}
    >
      {buttonText || (isLibrary ? '新建文档库' : '新建文档')}
    </Button>
  );

  return (
    <>
      {triggerElement}
      <Modal
        title={isLibrary ? '新建文档库' : '新建文档'}
        width={450}
        open={open}
        confirmLoading={submitting}
        closable={!submitting}
        maskClosable={!submitting}
        keyboard={!submitting}
        cancelButtonProps={{ disabled: submitting }}
        destroyOnHidden
        okText="确认"
        cancelText="取消"
        onOk={() => form.submit()}
        onCancel={handleCancel}
      >
        <Form
          form={form}
          layout="horizontal"
          labelCol={{ span: 6 }}
          autoComplete="off"
          onFinish={handleFinish}
        >
          <Form.Item
            name="title"
            label={isLibrary ? '文档库名称' : '文档标题'}
            rules={[
              {
                required: true,
                message: `请输入${isLibrary ? '文档库名称' : '文档标题'}`,
              },
            ]}
          >
            <Input autoFocus placeholder={isLibrary ? '请输入文档库名称' : '请输入文档标题'} />
          </Form.Item>
          {!isLibrary && (
            <Form.Item
              name="library_id"
              label="所属文档库"
              rules={[{ required: true, message: '请选择文档库' }]}
            >
              <Select
                options={libraries.map((lib) => ({ label: lib.title, value: lib.id }))}
                placeholder="请选择文档库"
              />
            </Form.Item>
          )}
          <Form.Item name="content" label="初始内容">
            <Input.TextArea
              rows={4}
              placeholder={isLibrary ? '请输入文档库描述' : '请输入文档初始内容'}
            />
          </Form.Item>
          <button type="submit" style={{ display: 'none' }} aria-hidden="true" tabIndex={-1} />
        </Form>
      </Modal>
    </>
  );
}
