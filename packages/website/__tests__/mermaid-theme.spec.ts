import { describe, expect, it } from 'vitest';
import {
  getMermaidConfig,
  normalizeMermaidThemeMode,
} from '../components/Markdown/mermaidTheme';

describe('mermaid theme config', () => {
  it('maps light mode to Mermaid official default theme', () => {
    expect(getMermaidConfig('light')).toMatchObject({
      startOnLoad: true,
      darkMode: false,
      theme: 'default',
      fontFamily: 'Trebuchet MS, Verdana, Arial, sans-serif',
    });
  });

  it('maps dark mode to Mermaid official dark theme', () => {
    expect(getMermaidConfig('dark')).toMatchObject({
      startOnLoad: true,
      darkMode: true,
      theme: 'dark',
      fontFamily: 'Trebuchet MS, Verdana, Arial, sans-serif',
    });
  });

  it('extends dark theme variables for readable nodes, clusters, edges, and actors', () => {
    const darkConfig = getMermaidConfig('dark') as {
      themeVariables: Record<string, unknown>;
    };
    expect(darkConfig.themeVariables).toMatchObject({
      primaryTextColor: '#e2e8f0',
      textColor: '#f1f5f9',
      titleColor: '#f1f5f9',
      clusterBkg: '#1e293b',
      clusterBorder: '#60a5fa',
      edgeLabelBackground: '#0f172a',
      lineColor: '#cbd5e1',
      actorTextColor: '#f1f5f9',
      actorBkg: '#1e293b',
      actorBorder: '#60a5fa',
    });
    expect(darkConfig.themeVariables.nodeTextColor).toBeUndefined();

    const lightConfig = getMermaidConfig('light') as {
      themeVariables: Record<string, unknown>;
    };
    expect(lightConfig.themeVariables.textColor).toBeUndefined();
    expect(lightConfig.themeVariables.clusterBkg).toBeUndefined();
  });

  it('normalizes unknown theme values back to light mode', () => {
    expect(normalizeMermaidThemeMode('light')).toBe('light');
    expect(normalizeMermaidThemeMode('dark')).toBe('dark');
    expect(normalizeMermaidThemeMode('auto')).toBe('light');
    expect(normalizeMermaidThemeMode(undefined)).toBe('light');
  });
});
