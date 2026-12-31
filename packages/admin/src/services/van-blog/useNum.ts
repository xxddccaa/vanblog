import { useState } from 'react';

export const useNum = (defaultNum: number, token = 'default'): [number, (newNum: number) => void] => {
  const key = `van-blog-admin-num-${token}`;
  // 获取 localstroge 的
  const localData = window.localStorage.getItem(key) || String(defaultNum);
  const [num, setNum] = useState<number>(parseInt(localData, 10));
  return [
    num,
    (newNum: number) => {
      window.localStorage.setItem(key, String(newNum));
      setNum(newNum);
    },
  ];
};
