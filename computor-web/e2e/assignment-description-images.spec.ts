import { test, expect, type Page, type Route } from '@playwright/test';
import JSZip from 'jszip';
import { normalizeLegacyHtml } from '../src/components/legacyMarkdownHtml';
import { descriptionImage } from '../src/components/student/studentDescription';

/**
 * Pictures a course text embeds as HTML show on the assignment page
 * (computor-org/issues#563). Most course texts are written for the VS Code
 * preview and wrap their pictures in `<div align="center"><img …></div>`; the
 * page renders Markdown with `skipHtml`, which dropped that block whole.
 */

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

// --- the rewrite ------------------------------------------------------------------------

test('an <img> in a centred <div> becomes a Markdown image', () => {
  const html = [
    '* Am Ende sollte deine Graphik so aussehen:',
    '',
    '<div align="center">',
    '<img src="mediaFiles/beta_absorption.png" alt="Test Image" width="50%" name="Beta-Absorption"/>',
    '</div>',
  ].join('\n');
  expect(normalizeLegacyHtml(html)).toBe([
    '* Am Ende sollte deine Graphik so aussehen:',
    '',
    '',
    '![Test Image](<mediaFiles/beta_absorption.png>)',
    '',
  ].join('\n'));
});

test('<center>, <span> and <br> go, an image without alt keeps its source', () => {
  expect(normalizeLegacyHtml('<center>\n<img src=\'mediaFiles/p.png\' style="width: 50%"/>\n</center>'))
    .toBe('\n![](<mediaFiles/p.png>)\n');
  expect(normalizeLegacyHtml('<span style="color: red;">rot</span> und<br>weiter')).toBe('rot und\nweiter');
  expect(normalizeLegacyHtml('<img alt="nothing">')).toBe('');
  expect(normalizeLegacyHtml('<img src="mediaFiles/a b.png" alt="[x]">')).toBe('![\\[x\\]](<mediaFiles/a b.png>)');
});

test('code is left as written', () => {
  const fenced = '```html\n<div align="center"><img src="x.png"></div>\n```\n<div>text</div>';
  expect(normalizeLegacyHtml(fenced)).toBe('```html\n<div align="center"><img src="x.png"></div>\n```\ntext');
  expect(normalizeLegacyHtml('~~~~\n<br>\n~~~\nstill code <br>\n~~~~\n<br>')).toBe('~~~~\n<br>\n~~~\nstill code <br>\n~~~~\n\n');
  expect(normalizeLegacyHtml('Use `<br>` or ``a ` <span>`` here<br>')).toBe('Use `<br>` or ``a ` <span>`` here\n');
  expect(normalizeLegacyHtml('a lone ` stays <span>x</span>')).toBe('a lone ` stays x');
});

test('a percent-encoded link finds the archived picture', () => {
  const description = { markdown: '', images: { 'mediaFiles/a b.png': 'data:a', 'mediaFiles/c.png': 'data:c' } };
  expect(descriptionImage(description, 'mediaFiles/a%20b.png')).toBe('data:a');
  expect(descriptionImage(description, './mediaFiles/c.png')).toBe('data:c');
  expect(descriptionImage(description, 'mediaFiles/missing.png')).toBeUndefined();
  expect(descriptionImage(null, 'mediaFiles/c.png')).toBeUndefined();
});

// --- the assignment page ----------------------------------------------------------------

const API_ORIGIN = 'http://localhost:8000';
const COURSE_ID = '20000000-0000-4000-8000-000000000563';
const COURSE = {
  id: COURSE_ID, title: 'Data Science mit Python – Grundlagen', path: 'dsp.basics',
  course_family_id: 'f-1', organization_id: 'o-1', language_code: 'de',
};
const ASSIGNMENT = {
  id: 'beta', path: 'week3.beta', position: 1, title: 'Beta-Absorption',
  course_content_kind_id: 'assignment', has_deployment: true,
};

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function archive(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('index_en.md', [
    '# Beta Absorption',
    '',
    '* In the end, your graph should look like this:',
    '',
    '<div align="center">',
    '<img src="mediaFiles/beta_absorption.png" alt="Reference plot" width="50%" name="Beta-Absorption"/>',
    '</div>',
    '',
    'Text after the picture.',
  ].join('\n'));
  zip.file('mediaFiles/beta_absorption.png', PNG);
  return zip.generateAsync({ type: 'nodebuffer' });
}

async function signIn(page: Page) {
  const description = await archive();
  await page.addInitScript(() => {
    sessionStorage.setItem('auth_user', JSON.stringify({
      id: 'learner', username: 'learner', email: 'learner@example.org',
      givenName: 'Course', familyName: 'Learner', role: 'student', systemRoles: [], language: 'en',
    }));
    sessionStorage.setItem('auth_provider', 'sso');
  });
  await page.route(`${API_ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    const item = { ...ASSIGNMENT, course_id: COURSE_ID, visible_effective: true };
    if (path === '/students/course-contents') return json(route, [item]);
    if (path === '/students/course-contents/beta/description') {
      return route.fulfill({ status: 200, contentType: 'application/zip', body: description });
    }
    if (path.endsWith('/description')) return json(route, { detail: 'Not found' }, 404);
    if (path.startsWith('/students/course-contents/beta')) return json(route, item);
    if (path === `/courses/${COURSE_ID}`) return json(route, COURSE);
    if (path === '/courses') return json(route, [COURSE]);
    if (path === '/auth/providers') return json(route, []);
    if (path.startsWith('/user/views')) return json(route, ['student']);
    if (path === '/user/scopes') return json(route, { is_admin: false, course: { [COURSE_ID]: ['_student'] } });
    if (path === '/user') {
      return json(route, {
        id: 'learner', email: 'learner@example.org', given_name: 'Course', family_name: 'Learner', user_roles: [],
        created_at: '2026-10-26T09:00:00Z', profile: { id: 'p', language_code: 'en' }, effective_language: 'en',
      });
    }
    if (path.startsWith('/api-tokens') || path.startsWith('/accounts')) return json(route, []);
    if (path.startsWith('/messages') || path.endsWith('/workspace-templates') || path === '/results' || path === '/submissions/artifacts') return json(route, []);
    return json(route, {});
  });
}

test('the reference plot of an HTML-embedded picture shows on the assignment page', async ({ page }) => {
  await signIn(page);
  await page.goto(`/courses/${COURSE_ID}/student/assignments/beta`);
  await expect(page.getByText('In the end, your graph should look like this:')).toBeVisible({ timeout: 15_000 });
  const picture = page.getByRole('img', { name: 'Reference plot' });
  await expect(picture).toBeVisible();
  await expect(picture).toHaveAttribute('src', /^data:image\/png;base64,/);
  expect(await picture.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(1);
  await expect(page.getByText('Text after the picture.')).toBeVisible();
});
