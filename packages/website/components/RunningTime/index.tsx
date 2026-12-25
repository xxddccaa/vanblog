"use client";

import React, { useEffect, useState } from "react";
import dayjs from "dayjs";

function formatElapsed(since: dayjs.Dayjs): string {
  const now = dayjs();
  const days = Math.max(0, now.diff(since, "days"));
  const hours = Math.max(0, now.diff(since, "hours") - days * 24);
  const mins = Math.max(0, now.diff(since, "minutes") - days * 24 * 60 - hours * 60);
  const secs = Math.max(
    0,
    now.diff(since, "seconds") - days * 24 * 60 * 60 - hours * 60 * 60 - mins * 60,
  );
  return `${days}天${hours}小时${mins}分${secs}秒`;
}

export default function RunningTime(props: {
  since: string;
  showRunningTime?: "true" | "false";
}) {
  const [elapsedText, setElapsedText] = useState("");

  useEffect(() => {
    if (props.showRunningTime !== "true") {
      setElapsedText("");
      return;
    }

    const since = dayjs(props.since);
    if (!since.isValid()) {
      setElapsedText("");
      return;
    }

    const update = () => {
      setElapsedText(formatElapsed(since));
    };

    update();
    const timer = window.setInterval(update, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [props.since, props.showRunningTime]);

  if (props.showRunningTime !== "true" || !elapsedText) {
    return null;
  }

  return (
    <p className="tabular-nums">
      <span>本站居然运行了 </span>
      <span>{elapsedText}</span>
    </p>
  );
}
