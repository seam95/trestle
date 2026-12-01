import React from 'react';
import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { SettingsChipGroup } from './SettingsSection';

const buttonFor = (markup: string, label: string): string => {
  const start = markup.indexOf(`>${label}</button>`);
  return markup.slice(markup.lastIndexOf('<button', start), start);
};

describe('SettingsChipGroup', () => {
  test('a chip with a tooltip keeps the tooltip trigger on its own button', () => {
    const markup = renderToStaticMarkup(
      <SettingsChipGroup
        value="ask"
        aria-label="Permission mode"
        onChange={() => undefined}
        options={[
          { value: 'ask', label: 'Ask', tooltip: 'Asks before each tool call' },
          { value: 'auto', label: 'Auto', tooltip: 'Runs the allowed tools' },
          { value: 'off', label: 'Off', disabled: true },
        ]}
      />,
    );

    const ask = buttonFor(markup, 'Ask');
    const auto = buttonFor(markup, 'Auto');
    const off = buttonFor(markup, 'Off');
    expect(ask).toContain('data-base-ui-tooltip-trigger');
    expect(ask).toContain('aria-pressed="true"');
    expect(auto).toContain('data-base-ui-tooltip-trigger');
    expect(auto).toContain('aria-pressed="false"');
    expect(off).toContain('disabled');
    expect(markup).toContain('role="group" aria-label="Permission mode"');
  });
});
