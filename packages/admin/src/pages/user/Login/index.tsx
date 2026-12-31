import AuthThemeSync from '@/components/AuthThemeSync';
import Footer from '@/components/Footer';
import {
  login,
  getPublicSiteInfo,
  fetchAllMeta,
  getPrivateSiteAccess,
} from '@/services/van-blog/api';
import { encryptPwd } from '@/services/van-blog/encryptPwd';
import { LockOutlined, UserOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, Form, Input, message } from 'antd';
import { history, useModel } from '@umijs/max';
import { useState, useEffect } from 'react';
import { getAdminAssetPath } from '@/utils/getAssetPath';
import { applyAdminFavicon, resolveAdminBrandLogo } from '@/utils/adminBranding';
import {
  consumeAdminAuthExpiredReason,
  getSafeSiteReturnPath,
  getStoredAdminToken,
  storeAdminToken,
  syncAdminAccessCookie,
} from '@/utils/adminSession';
import styles from './index.less';

const Login = () => {
  const type = 'account';
  const { setInitialState } = useModel('@@initialState');
  const [form] = Form.useForm();
  const [siteInfo, setSiteInfo] = useState(null);
  const [authExpiredReason, setAuthExpiredReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const redirectToAdmin = (redirect) => {
    if (!redirect) {
      window.location.assign('/admin/');
      return;
    }
    if (/^https?:\/\//i.test(redirect)) {
      // Never send a freshly logged-in admin to another site.
      let target = null;
      try {
        target = new URL(redirect);
      } catch {
        target = null;
      }
      window.location.assign(
        target && target.origin === window.location.origin ? target.href : '/admin/',
      );
      return;
    }
    const normalizedPath = redirect.startsWith('/admin')
      ? redirect
      : `/admin${redirect.startsWith('/') ? redirect : `/${redirect}`}`;
    window.location.assign(normalizedPath);
  };

  // 获取站点信息
  useEffect(() => {
    const fetchSiteInfo = async () => {
      try {
        const { data } = await getPublicSiteInfo();
        setSiteInfo(data);
        applyAdminFavicon(data);
      } catch (error) {
        console.error('获取站点信息失败:', error);
      }
    };
    fetchSiteInfo();
  }, []);

  // Coming from a private site page while already logged in: refresh the access
  // cookie and go straight back once the stored session is confirmed valid.
  useEffect(() => {
    const returnPath = getSafeSiteReturnPath(
      new URLSearchParams(window.location.search).get('return'),
    );
    const token = getStoredAdminToken();
    if (!returnPath || !token) {
      return;
    }
    getPrivateSiteAccess(token)
      .then((response) => {
        if (response?.data?.allowed) {
          syncAdminAccessCookie(token);
          window.location.assign(returnPath);
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const reason = consumeAdminAuthExpiredReason();
    if (!reason) {
      return;
    }
    setAuthExpiredReason(reason);
  }, []);

  const handleSubmit = async (values) => {
    try {
      const msg = await login({ ...values, type });
      if (msg?.statusCode !== 200 || !msg?.data?.token) {
        message.error(msg?.message || '登录失败，请检查用户名和密码');
        return;
      }

      message.success('登录成功！');
      const token = msg.data.token;
      const user = {
        name: msg.data.user.name,
        id: msg.data.user.id,
      };

      storeAdminToken(token);

      let meta = {};
      try {
        const metaResponse = await fetchAllMeta({ skipErrorHandler: true });
        if (metaResponse?.statusCode === 200 || metaResponse?.statusCode === 233) {
          meta = metaResponse?.data || {};
        }
      } catch (metaError) {
        console.error('登录后获取后台初始化数据失败:', metaError);
      }

      await setInitialState((s) => ({
        ...s,
        token,
        user,
        ...meta,
      }));

      const searchParams = new URLSearchParams(window.location.search);
      const returnPath = getSafeSiteReturnPath(searchParams.get('return'));
      if (returnPath) {
        window.location.assign(returnPath);
        return;
      }
      const redirect = history?.location?.query?.redirect || searchParams.get('redirect');
      redirectToAdmin(redirect || '/');
    } catch (error) {
      console.error('登录请求失败:', error);
      message.error(error?.message || '登录失败，请稍后重试');
    }
  };

  // 渲染备案信息footer
  const renderBeianFooter = () => {
    if (!siteInfo) return null;

    const { beianNumber, beianUrl, gaBeianNumber, gaBeianUrl, gaBeianLogoUrl, since } = siteInfo;
    const currentYear = new Date().getFullYear();
    const sinceYear = since ? new Date(since).getFullYear() : currentYear;

    const footerStyle: React.CSSProperties = {
      textAlign: 'center',
      fontSize: '12px',
      lineHeight: '20px',
      color: '#666',
      marginTop: '32px',
    };

    const linkStyle = {
      color: '#666',
      textDecoration: 'none',
    };

    const linkHoverStyle = {
      textDecoration: 'underline',
    };

    return (
      <footer style={footerStyle}>
        {beianNumber && (
          <p style={{ marginBottom: '4px' }}>
            ICP 编号:&nbsp;
            <a
              href={beianUrl || 'https://beian.miit.gov.cn'}
              target="_blank"
              rel="noopener noreferrer"
              style={linkStyle}
              onMouseOver={(e) => ((e.currentTarget as HTMLAnchorElement).style.textDecoration = 'underline')}
              onMouseOut={(e) => ((e.currentTarget as HTMLAnchorElement).style.textDecoration = 'none')}
            >
              {beianNumber}
            </a>
          </p>
        )}
        {gaBeianNumber && (
          <p
            style={{
              marginBottom: '4px',
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              flexWrap: 'wrap',
            }}
          >
            <span>公安备案:&nbsp;</span>
            {gaBeianLogoUrl && (
              <img
                src={gaBeianLogoUrl}
                alt="公安备案 logo"
                width="20"
                style={{ marginRight: '4px', verticalAlign: 'middle' }}
              />
            )}
            <a
              href={gaBeianUrl || 'https://beian.mps.gov.cn/#/query/webSearch'}
              target="_blank"
              rel="noopener noreferrer"
              style={linkStyle}
              onMouseOver={(e) => ((e.currentTarget as HTMLAnchorElement).style.textDecoration = 'underline')}
              onMouseOut={(e) => ((e.currentTarget as HTMLAnchorElement).style.textDecoration = 'none')}
            >
              {gaBeianNumber}
            </a>
          </p>
        )}
        <p style={{ userSelect: 'none', marginBottom: '4px' }}>
          © {sinceYear === currentYear ? currentYear : `${sinceYear} - ${currentYear}`}
        </p>
      </footer>
    );
  };

  const loginLogo = resolveAdminBrandLogo(siteInfo);

  return (
    <div
      className={styles.container}
      style={
        {
          '--login-background-image': `url(${getAdminAssetPath('background.svg')})`,
        } as React.CSSProperties
      }
    >
      <AuthThemeSync siteInfo={siteInfo} />
      <div className={styles.content}>
        <div className={`ant-pro-form-login-container ${styles.loginForm}`}>
          <div className={styles.loginHeader}>
            <div className={styles.loginHeaderTop}>
              <span className={styles.loginLogo}>
                <img alt="logo" src={loginLogo} />
              </span>
              <span className={`ant-pro-form-login-title ${styles.loginTitle}`}>VanBlog</span>
            </div>
            <div className={`ant-pro-form-login-desc ${styles.loginDesc}`}>
              VanBlog 博客管理后台
            </div>
          </div>

          {authExpiredReason ? (
            <Alert
              showIcon
              type="warning"
              message={authExpiredReason}
              style={{ marginBottom: 24 }}
            />
          ) : null}

          <Form
            form={form}
            initialValues={{
              autoLogin: true,
            }}
            onFinish={async (values) => {
              const { username, password } = values;
              setSubmitting(true);
              try {
                await handleSubmit({
                  username,
                  password: encryptPwd(username, password),
                });
              } finally {
                setSubmitting(false);
              }
            }}
          >
            <Form.Item
              name="username"
              rules={[
                {
                  required: true,
                  message: '用户名是必填项！',
                },
              ]}
            >
              <Input
                size="large"
                autoComplete="off"
                prefix={<UserOutlined className={styles.prefixIcon} />}
                placeholder="用户名"
              />
            </Form.Item>
            <Form.Item
              name="password"
              rules={[
                {
                  required: true,
                  message: '密码是必填项！',
                },
              ]}
            >
              <Input.Password
                size="large"
                autoComplete="off"
                prefix={<LockOutlined className={styles.prefixIcon} />}
                placeholder="密码"
              />
            </Form.Item>
            <div
              style={{
                marginBottom: 24,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <Form.Item name="autoLogin" valuePropName="checked" noStyle>
                <Checkbox>自动登录</Checkbox>
              </Form.Item>
              <a
                onClick={() => {
                  history.push('/user/restore');
                }}
              >
                忘记密码
              </a>
            </div>
            <Form.Item style={{ marginBottom: 0 }}>
              <Button type="primary" htmlType="submit" size="large" block loading={submitting}>
                登录
              </Button>
            </Form.Item>
          </Form>
        </div>

        {renderBeianFooter()}
      </div>
      <Footer />
    </div>
  );
};

export default Login;
