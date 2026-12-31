import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SecretsModal } from '../components/SecretsModal';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { RustBlueprintPanel } from '../components/RustBlueprintPanel';
import { NeuralRecallPanel } from '../components/chat/NeuralRecallPanel';
import { sanitizeInlineStyle, sanitizeLinkUrl, sanitizeMediaUrl } from './safeHtml';
import { DEFAULT_BACKEND_CONFIG } from './seedData';

test('SecretsModal renders add form, secret list, and built-in default option safely', () => {
  const html = renderToStaticMarkup(
    React.createElement(SecretsModal, {
      secrets: [
        {
          id: 's1',
          label: 'OpenRouter Test',
          value: 'sk-or-secret-never-render-me',
          maskedPreview: 'sk-or-...r-me',
          createdAt: Date.now(),
        },
      ],
      selectedSecretId: 's1',
      allowBuiltInServerDefault: true,
      providerLabel: 'Gemini',
      onSelectSecret: () => {},
      onAddSecret: () => 's2',
      onDeleteSecret: () => {},
      onClose: () => {},
    })
  );
  assert.ok(html.includes('Secrets Vault'));
  assert.ok(html.includes('OpenRouter Test'));
  assert.ok(html.includes('sk-or-...r-me'));
  assert.ok(!html.includes('sk-or-secret-never-render-me'), 'raw secret value must never appear in HTML');
  assert.ok(html.includes('Built-in Server Secret'));
});

test('ErrorBoundary renders children when healthy', () => {
  const html = renderToStaticMarkup(
    React.createElement(
      ErrorBoundary,
      null,
      React.createElement('div', { id: 'healthy-child' }, 'Stable studio ready')
    )
  );
  assert.ok(html.includes('Stable studio ready'));
});

test('RustBlueprintPanel renders collapsed toggle header cleanly', () => {
  const html = renderToStaticMarkup(
    React.createElement(RustBlueprintPanel, {
      onDownloadFile: () => {},
      onNotify: () => {},
    })
  );
  assert.ok(html.includes('Rust Server Blueprint'));
  assert.ok(html.includes('aria-expanded="false"'));
});

test('NeuralRecallPanel renders opt-in toggle and indexed coverage count', () => {
  const html = renderToStaticMarkup(
    React.createElement(NeuralRecallPanel, {
      digests: [
        {
          id: 'd1',
          rangeStart: 0,
          rangeEnd: 4,
          text: 'Test scene',
          keywords: ['test'],
          neuralVec: 'AAAA',
          neuralModel: 'gemini-embedding-2',
          createdAt: 1000,
        },
        {
          id: 'd2',
          rangeStart: 5,
          rangeEnd: 9,
          text: 'Second scene',
          keywords: ['second'],
          createdAt: 2000,
        },
      ],
      neuralSettings: {
        enabled: true,
        provider: 'gemini',
        model: 'gemini-embedding-2',
      },
      backendConfig: DEFAULT_BACKEND_CONFIG,
      secrets: [],
      onUpdateNeuralSettings: () => {},
      onReplaceDigests: () => {},
    })
  );
  assert.ok(html.includes('Neural Hybrid+'));
  assert.ok(html.includes('1 / 2 indexed'));
  assert.ok(html.includes('Index Thread Memories'));
});

test('safeHtml sanitizers block javascript URLs, unsafe media, and dangerous inline CSS', () => {
  assert.equal(sanitizeLinkUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeLinkUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(sanitizeLinkUrl('https://example.com/guide'), 'https://example.com/guide');
  assert.equal(sanitizeMediaUrl('javascript:alert(1)'), null);
  const style = sanitizeInlineStyle(
    'color: #d97a5c; position: fixed; z-index: 9999; background: url(https://evil.test/p.png); font-weight: bold'
  );
  assert.equal(style.color, '#d97a5c');
  assert.equal(style.position, undefined);
  assert.equal(style.zIndex, undefined);
  assert.equal(style.background, undefined);
});
