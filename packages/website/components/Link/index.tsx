'use client';

import React from 'react';
import NextLink from 'next/link';
import { useStyleConfig } from '../../utils/styleContext';

export default function Link(props: React.ComponentProps<typeof NextLink>) {
  const preview = useStyleConfig()?.preview;
  return <NextLink {...props} prefetch={preview ? false : props.prefetch} />;
}
