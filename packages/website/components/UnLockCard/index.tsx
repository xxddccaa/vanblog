import { useState, useEffect, useRef } from "react";
import { getArticleByIdOrPathnameWithPassword, getArticleByIdOrPathnameWithAdminToken } from "../../api/getArticles";
import toast from "react-hot-toast";
import Loading from "../Loading";

export default function (props: {
  id: number | string;
  setLock: (l: boolean) => void;
  setContent: (s: string) => void;
  onUnlock?: (article: { content: string; contentFormat?: "markdown" | "html" }) => void;
}) {
  const [value, setValue] = useState("");
  const [loading, setLoading] = useState(false);
  const manualRequest = useRef<Promise<unknown> | null>(null);
  const pending = useRef<{
    id: number | string;
    request: ReturnType<typeof getArticleByIdOrPathnameWithAdminToken>;
  } | null>(null);

  useEffect(() => {
    setValue('');
    return () => {
      manualRequest.current = null;
    };
  }, [props.id]);

  // 检查admin token并尝试自动解锁
  useEffect(() => {
    const token = localStorage.getItem('token') || sessionStorage.getItem('token');
    if (!token) {
      pending.current = null;
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    if (pending.current?.id !== props.id) {
      pending.current = {
        id: props.id,
        request: getArticleByIdOrPathnameWithAdminToken(props.id, token),
      };
    }
    pending.current.request.catch(() => null).then((article) => {
      if (!active) return;
      pending.current = null;
      setLoading(false);
      if (!article) return;
      onSuccess("Admin自动解锁成功！");
      props.onUnlock?.(article);
      props.setContent(article.content);
      props.setLock(false);
    });
    return () => {
      active = false;
    };
  }, [props.id]);

  const onSuccess = (message: string) => {
    toast.success(message, {
      className: "toast",
    });
  };
  const onError = (message: string) => {
    toast.error(message, {
      className: "toast",
    });
  };
  const handleClick = async () => {
    if (manualRequest.current) return;
    if (value == "") {
      onError("输入不能为空！");
      return;
    }
    setLoading(true);
    const request = getArticleByIdOrPathnameWithPassword(props.id, value);
    manualRequest.current = request;
    const article = await request.catch(() => null);
    if (manualRequest.current !== request) return;
    manualRequest.current = null;
    setLoading(false);
    if (!article) {
      onError("密码错误！请重试！");
      return;
    }
    onSuccess("解锁成功！");
    props.onUnlock?.(article);
    props.setContent(article.content);
    props.setLock(false);
  };
  return (
    <>
      <Loading loading={loading}>
        <div className="mb-2">
          <p className="mb-2 text-sm text-gray-600 dark:text-dark ">
            文章已加密，请输入密码后查看：
          </p>
          <div className="flex items-center">
            <div className="vb-surface-card-subtle rounded-md overflow-hidden flex-grow">
              <input
                type="password"
                value={value}
                onChange={(ev) => {
                  setValue(ev.currentTarget.value);
                }}
                placeholder={"请输入密码"}
                className="ml-2 w-full text-sm dark:text-dark "
                style={{
                  height: 32,
                  appearance: "none",
                  border: "none",
                  outline: "medium",
                  backgroundColor: "inherit",
                }}
              ></input>
            </div>
            <button
              onClick={handleClick}
              className="flex-grow-0 ml-2 h-8 w-20 rounded-md vb-surface-card-subtle text-sm text-gray-600 dark:text-dark transition-colors hover:text-gray-900 dark:hover:text-white"
            >
              确认
            </button>
          </div>
        </div>
      </Loading>
    </>
  );
}
