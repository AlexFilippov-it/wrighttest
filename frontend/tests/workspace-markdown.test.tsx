import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderToStaticMarkup} from 'react-dom/server';
import WorkspaceMarkdown from '../src/components/WorkspaceMarkdown';
import React from 'react';

test('workspace reply renders basic Markdown and keeps raw HTML and unsafe URI inert',()=>{
 const html=renderToStaticMarkup(<WorkspaceMarkdown text={'### Итог\n**Успех** и `code`\n1. Первый\n2. Второй\n<script>alert(1)</script>\n[опасная](javascript:alert(1))\n[ссылка](https://example.test/)'} />);
 assert(html.includes('<strong>Успех</strong>'));assert(html.includes('<code>code</code>'));assert(html.includes('<ol'));assert(html.includes('<li>Первый</li>'));
 assert(!html.includes('<script>'));assert(!html.includes('href="javascript:'));assert(html.includes('href="https://example.test/"'));assert(html.includes('noopener noreferrer nofollow'));
});
