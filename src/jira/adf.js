/**
 * Tiny helpers for Atlassian Document Format (ADF), the JSON format Jira
 * Cloud uses for rich text in descriptions and comments.
 * Spec: https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/
 */

export const text = (value, marks) => ({ type: 'text', text: String(value), ...(marks ? { marks } : {}) });
export const strong = (value) => text(value, [{ type: 'strong' }]);
export const em = (value) => text(value, [{ type: 'em' }]);
export const code = (value) => text(value, [{ type: 'code' }]);

/** Removes empty text nodes (ADF rejects text nodes with an empty string). */
const clean = (nodes) => nodes.flat().filter((n) => n && !(n.type === 'text' && n.text === ''));

export const paragraph = (...content) => ({ type: 'paragraph', content: clean(content) });
export const heading = (level, value) => ({ type: 'heading', attrs: { level }, content: [text(value)] });
export const rule = () => ({ type: 'rule' });

export const bulletList = (items) => ({
  type: 'bulletList',
  content: items.filter(Boolean).map((item) => ({
    type: 'listItem',
    content: [paragraph(...(Array.isArray(item) ? item : [item]))]
  }))
});

export const codeBlock = (value, language = 'text') => ({
  type: 'codeBlock', attrs: { language }, content: value ? [text(value)] : []
});

/** Coloured info/warning/error/success panel. */
export const panel = (panelType, ...content) => ({ type: 'panel', attrs: { panelType }, content: clean(content) });

export const blockquote = (value) => ({ type: 'blockquote', content: [paragraph(text(value || '(no comment)'))] });

export const doc = (...content) => ({ type: 'doc', version: 1, content: clean(content) });

/** "Label: value" pair used in lists, skipping empty values. */
export const field = (label, value) => (value === null || value === undefined || value === '' ? null : [strong(`${label}: `), text(value)]);
