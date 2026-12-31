import { Button, message, Upload } from 'antd';
import ImgCrop from 'antd-img-crop';
import { RcFile } from 'antd/lib/upload';
export default function (props: {
  setLoading: (loading: boolean) => void;
  text: string;
  onFinish: Function;
  url: string;
  accept: string;
  muti: boolean;
  crop?: boolean;
  folder?: boolean;
  customUpload?: boolean;
  basePath?: string | undefined;
  loading?: boolean;
  plainText?: boolean;
}) {
  const upload = (file: RcFile, rPath: string) => {
    const formData = new FormData();
    let fileName = rPath || file.name;
    if (!props.folder && props.basePath) {
      fileName = `${props.basePath}/${file.name}`;
    }
    formData.append('file', file, fileName);
    props.setLoading(true);
    
    // 检测是否为初始化上传
    const isInitUpload = props.url.includes('/init/upload');
    
    const separator = props.url.includes('?') ? '&' : '?';
    fetch(`${props.url}${separator}name=${encodeURIComponent(fileName)}`, {
      method: 'POST',
      body: formData,
      headers: {
        token: (() => {
          return window.localStorage.getItem('token') || 'null';
        })(),
      },
    })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.message || `HTTP ${res.status}`);
        }
        return data;
      })
      .then((data) => {
        if (isInitUpload) {
          if (data.statusCode === 233 && data.message === '未初始化!') {
            const mockResponse = {
              status: 'done',
              name: fileName,
              response: {
                statusCode: 200,
                data: {
                  isNew: true,
                  src: `/static/img/${file.name}`,
                },
              },
            };
            props?.onFinish(mockResponse);
            return;
          }
        }

        if (typeof data?.statusCode === 'number' && data.statusCode !== 200) {
          throw new Error(data?.message || '上传失败');
        }

        props?.onFinish(file, fileName);
      })
      .catch((err) => {
        console.error('Upload failed:', err);
        message.error(`${fileName} 上传失败!`);
      })
      .finally(() => {
        props.setLoading(false);
      });
  };
  const Core = (
    <Upload
      showUploadList={false}
      // name="file"
      multiple={props.muti}
      accept={props.accept}
      action={props.url}
      directory={props.folder}
      beforeUpload={
        props.customUpload
          ? (file, fileList) => {
              let rPath = file.webkitRelativePath;
              if (rPath && rPath.split('/').length >= 2) {
                rPath = rPath.split('/').slice(1).join('/');
              }
              upload(file, rPath);
              return false;
            }
          : undefined
      }
      headers={{
        token: (() => {
          return window.localStorage.getItem('token') || 'null';
        })(),
      }}
      onChange={(info) => {
        props?.setLoading(true);
        
        // 检测是否为初始化上传
        const isInitUpload = props.url.includes('/init/upload');
        if (isInitUpload) {
          console.log("初始化上传状态:", info.file.status, info.file);
        }
        
        if (info.file.status !== 'uploading') {
          // console.log(info.file, info.fileList);
        }
        if (info.file.status === 'done') {
          props?.setLoading(false);
          
          // 打印上传成功的响应
          if (isInitUpload) {
            console.log("初始化上传成功响应:", info.file.response);
          }
          
          props?.onFinish(info.file);
        } else if (info.file.status === 'error') {
          console.error("上传错误:", info.file.error);
          message.error(`${info.file.name} 上传失败!`);
          props?.setLoading(false);
        }
      }}
    >
      {props.plainText ? (
        props.text
      ) : (
        <Button type="primary" loading={props.loading}>
          {props.text}
        </Button>
      )}
    </Upload>
  );
  if (props.crop) {
    return (
      <ImgCrop quality={1} fillColor="rgba(255,255,255,0)">
        {Core}
      </ImgCrop>
    );
  } else {
    return Core;
  }
}
