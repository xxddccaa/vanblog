import React from "react";
import ImageBox from "../ImageBox";
import RunningTime from "../RunningTime";
import Viewer from "../Viewer";

export default function ({
  ipcHref,
  ipcNumber,
  since,
  version,
  gaBeianLogoUrl,
  gaBeianNumber,
  gaBeianUrl,
  showRunningTime,
}: {
  // 公安备案
  gaBeianNumber: string;
  gaBeianUrl: string;
  gaBeianLogoUrl: string;
  // ipc
  ipcNumber: string;
  ipcHref: string;
  since: string;
  version: string;
  showRunningTime?: 'true' | 'false';
}) {
  return (
    <footer className="text-center text-sm space-y-1 mt-auto pt-8 md:pt-12 text-vb-ink-muted footer-icp-number">
      {Boolean(ipcNumber) && (
        <p className="">
          ICP 编号:&nbsp;
          <a
            href={ipcHref}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-vb-accent hover:underline-offset-2 hover:underline transition"
          >
            {ipcNumber}
          </a>
        </p>
      )}
      {Boolean(gaBeianNumber) && (
        <p className="flex justify-center items-center footer-gongan-beian">
          公安备案:&nbsp;
          {Boolean(gaBeianLogoUrl) && (
            <ImageBox
              src={gaBeianLogoUrl}
              lazyLoad={true}
              alt="公安备案 logo"
              width={20}
              height={20}
            />
          )}
          <a
            href={gaBeianUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-vb-accent hover:underline-offset-2 hover:underline transition"
          >
            {gaBeianNumber}
          </a>
        </p>
      )}
      <RunningTime since={since} showRunningTime={showRunningTime}></RunningTime>
      <p className="select-none footer-copy-right">
        © {new Date(since).getFullYear()} - {new Date().getFullYear()}
      </p>
      <p className="select-none footer-viewer">
        <Viewer></Viewer>
      </p>
    </footer>
  );
}
